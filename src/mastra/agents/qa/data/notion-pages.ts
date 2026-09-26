// 質問のたびに、連携済みの Notion ページを探す。Q&A_FAQ 以外も回答に使う。
// 稼働者・判断ログ・契約一覧は対象にしない。

import { env } from '../../../shared/env.js';
import { notion, notionEnabled, GOLD_DB, WORKERS_DB } from '../../../shared/notion/client.js';
import type { KbEntry } from './kb.js';
import { qaDbId } from './kb-store.js';
import { looksSensitive } from '../logic/disclosure.js';

type Rich = { plain_text?: string };
type NotionBlock = { type?: string; has_children?: boolean; id?: string; [key: string]: any };
type NotionParent = { type?: string; database_id?: string; data_source_id?: string };

export function normNotionId(id: string): string {
  return id.replace(/-/g, '').toLowerCase();
}

export function excludedDatabaseIds(): Set<string> {
  return new Set(
    [WORKERS_DB, GOLD_DB, env('NOTION_CONTRACTS_DB') ?? '', qaDbId()]
      .map(normNotionId)
      .filter(Boolean),
  );
}

export function parentDatabaseId(parent: NotionParent | undefined): string {
  if (!parent) return '';
  return parent.database_id || parent.data_source_id || '';
}

function plain(rich: Rich[] | undefined): string {
  const items = Array.isArray(rich) ? rich : [];
  return items.map((item) => item.plain_text ?? '').join('');
}

export function blockLine(block: NotionBlock): string {
  const type = block.type ?? '';
  const rich = block[type]?.rich_text as Rich[] | undefined;
  return plain(rich).trim();
}

/** データベースの行は本文ブロックが空で、文章が列にある。 */
export function propertyLines(properties: Record<string, any> | undefined): string[] {
  const lines: string[] = [];
  for (const [name, prop] of Object.entries(properties ?? {})) {
    if (prop?.type === 'rich_text') {
      const text = plain(prop.rich_text).trim();
      if (text) lines.push(text);
    } else if (prop?.type === 'select' && prop.select?.name) {
      lines.push(`${name}: ${prop.select.name}`);
    } else if (prop?.type === 'status' && prop.status?.name) {
      lines.push(`${name}: ${prop.status.name}`);
    } else if (prop?.type === 'multi_select') {
      const names = (prop.multi_select ?? []).map((item: { name?: string }) => item.name).filter(Boolean);
      if (names.length) lines.push(`${name}: ${names.join('、')}`);
    }
  }
  return lines;
}

function overlap(question: string, text: string): number {
  const q = question.normalize('NFKC').toLowerCase();
  const t = text.normalize('NFKC').toLowerCase();
  let score = 0;
  for (let i = 0; i < q.length - 1; i++) {
    const pair = q.slice(i, i + 2);
    if (pair.trim().length < 2) continue;
    if (t.includes(pair)) score += 1;
  }
  return score;
}

/** 質問と重なる段落だけを返す。重なりが無ければ空。 */
export function excerptFor(question: string, lines: string[]): string {
  const hits = lines
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({ line, score: overlap(question, line) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  let text = '';
  for (const hit of hits) {
    if (text.includes(hit.line)) continue;
    const next = text ? `${text}\n${hit.line}` : hit.line;
    if (next.length > 700) break;
    text = next;
  }
  return text;
}

export function entryFromPage(args: {
  id: string;
  title: string;
  lines: string[];
  question: string;
}): KbEntry | undefined {
  if (looksSensitive(args.question) || looksSensitive(args.title)) return undefined;
  const body = excerptFor(args.question, args.lines);
  if (!body || looksSensitive(body)) return undefined;
  const links = [...new Set([notionUrl(args.id), ...urlsIn(args.lines.join('\n'))])];
  return {
    id: `page_${normNotionId(args.id)}`,
    title: args.title || 'Notion',
    body,
    tags: [],
    minRole: '社員',
    sensitive: false,
    questions: [args.question.trim()],
    links,
  };
}

function titleOf(page: { properties?: Record<string, any> }): string {
  for (const prop of Object.values(page.properties ?? {})) {
    if (prop?.type === 'title') return plain(prop.title);
  }
  return '';
}

async function linesOf(blockId: string, depth: number): Promise<string[]> {
  const lines: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await notion().blocks.children.list({
      block_id: blockId,
      start_cursor: cursor,
      page_size: 50,
    });
    for (const block of page.results as NotionBlock[]) {
      const line = blockLine(block);
      if (line) lines.push(line);
      const nested = block.has_children && block.id && depth < 1
        && block.type !== 'child_page'
        && block.type !== 'child_database';
      if (nested && block.id) lines.push(...await linesOf(block.id, depth + 1));
      if (lines.join('\n').length > 4000) return lines;
    }
    cursor = page.has_more ? page.next_cursor ?? undefined : undefined;
  } while (cursor);
  return lines;
}

export type FinanceRow = {
  year: string;
  month: string;
  monthOrder: number;
  kind: string;
  sales?: number;
  operating?: number;
  ordinary?: number;
};

export function wantsFinance(question: string): boolean {
  return /業績|売上|財務/.test(question);
}

function num(prop: { type?: string; number?: number | null } | undefined): number | undefined {
  return prop?.type === 'number' && typeof prop.number === 'number' ? prop.number : undefined;
}

function sel(prop: { type?: string; select?: { name?: string } | null } | undefined): string {
  return prop?.type === 'select' ? prop.select?.name ?? '' : '';
}

export function financeRowsOf(pages: { properties: Record<string, any> }[]): FinanceRow[] {
  return pages.flatMap((page) => {
    const props = page.properties;
    const year = sel(props['会計年度']);
    const month = sel(props['月']);
    if (!year || !month) return [];
    return [{
      year,
      month,
      monthOrder: num(props['月順']) ?? 0,
      kind: sel(props['種別']),
      sales: num(props['売上高']),
      operating: num(props['営業利益']),
      ordinary: num(props['経常利益']),
    }];
  });
}

function yen(amount: number | undefined): string | undefined {
  if (amount === undefined) return undefined;
  return `¥${amount.toLocaleString('ja-JP')}`;
}

/** 実績の新しい順に、直近3か月を文面にする。 */
export function formatFinance(rows: FinanceRow[]): string {
  const actual = rows
    .filter((row) => row.kind === '実績')
    .sort((a, b) => b.year.localeCompare(a.year) || b.monthOrder - a.monthOrder)
    .slice(0, 3);
  if (actual.length === 0) return '';
  const lines = actual.map((row) => {
    const parts = [
      yen(row.sales) ? `売上高 ${yen(row.sales)}` : '',
      yen(row.operating) ? `営業利益 ${yen(row.operating)}` : '',
      yen(row.ordinary) ? `経常利益 ${yen(row.ordinary)}` : '',
    ].filter(Boolean);
    return `${row.year} ${row.month} ${parts.join('、')}`;
  });
  return ['直近3か月の実績です。', '', ...lines].join('\n');
}

export function notionUrl(id: string): string {
  return `https://www.notion.so/${id.replace(/-/g, '')}`;
}

export function urlsIn(text: string): string[] {
  return [...text.matchAll(/https?:\/\/[^\s)]+/g)].map((match) => match[0]);
}

async function financeDatabaseId(): Promise<string> {
  const found = await notion().search({
    query: '月次財務',
    filter: { property: 'object', value: 'page' },
    page_size: 10,
  });
  for (const result of found.results) {
    if (result.object !== 'page' || !('properties' in result) || !('parent' in result)) continue;
    if (!('売上高' in result.properties)) continue;
    return parentDatabaseId(result.parent as NotionParent);
  }
  return '';
}

async function financeEntry(question: string): Promise<KbEntry | undefined> {
  if (!wantsFinance(question)) return undefined;
  const databaseId = await financeDatabaseId();
  if (!databaseId) return undefined;
  const rows: { properties: Record<string, any> }[] = [];
  let cursor: string | undefined;
  do {
    const page = await notion().databases.query({
      database_id: databaseId,
      start_cursor: cursor,
      page_size: 100,
    });
    rows.push(...page.results.filter((row) => 'properties' in row) as { properties: Record<string, any> }[]);
    cursor = page.has_more ? page.next_cursor ?? undefined : undefined;
  } while (cursor);
  const body = formatFinance(financeRowsOf(rows));
  if (!body) return undefined;
  return {
    id: `page_finance_${normNotionId(databaseId)}`,
    title: 'SVSS月次財務データ',
    body,
    tags: ['業績', '売上', '財務'],
    minRole: '社員',
    sensitive: false,
    questions: [question.trim()],
    links: [notionUrl(databaseId)],
    followUp: '見込は同じ表にあります。',
  };
}

const DEFAULT_INTRANET = 'a9a710ff6e8c4439aa635368fe114dab';
const INTRANET_TTL_MS = 10 * 60 * 1000;

export type IntranetPage = {
  id: string;
  title: string;
  section: string;
  tags: string[];
};

const ALIASES: [string, string][] = [
  ['オンボ', 'オンボーディング'],
];

export function intranetPageId(): string {
  return env('NOTION_INTRANET_PAGE') ?? DEFAULT_INTRANET;
}

function normText(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

/** 質問から話題だけを取り、短縮形は正式な語も足す。 */
export function topicNeedles(question: string): string[] {
  const q = normText(question).replace(/[？?！!。]/g, '').trim();
  const topic = q.replace(/(について|に関して|の話|の内容)?(を)?(教えて(ください|下さい)?|知りたい(です)?|ください|下さい|とは|って何|ですか)+$/g, '').trim();
  const base = topic.length >= 2 ? topic : '';
  if (!base) return [];
  const needles = new Set<string>([base]);
  for (const [short, full] of ALIASES) {
    if (base.includes(short) && !base.includes(full)) needles.add(full);
  }
  return [...needles];
}

export function sectionLabel(section: string): string {
  const text = section.normalize('NFKC').replace(/^[^\p{L}\p{N}]+/u, '').trim();
  return text || section.trim();
}

function includesNeedle(hay: string, needle: string): boolean {
  return normText(hay).includes(needle);
}

export function rankIntranet(
  pages: IntranetPage[],
  question: string,
): { kind: 'one'; page: IntranetPage } | { kind: 'group'; label: string; pages: IntranetPage[] } | undefined {
  const needles = topicNeedles(question);
  if (needles.length === 0) return undefined;
  const titleScore = (page: IntranetPage) => needles.reduce((sum, needle) => (
    sum + (includesNeedle(page.title, needle) ? needle.length : 0)
  ), 0);
  const sectionScore = (page: IntranetPage) => {
    const hay = [page.section, ...page.tags].join('\n');
    return needles.reduce((sum, needle) => sum + (includesNeedle(hay, needle) ? needle.length : 0), 0);
  };
  const titled = pages.filter((page) => titleScore(page) > 0)
    .sort((a, b) => titleScore(b) - titleScore(a));
  if (titled[0] && titleScore(titled[0]) > 0) return { kind: 'one', page: titled[0] };

  const sectioned = pages.filter((page) => sectionScore(page) > 0);
  const bestNeedle = [...needles].sort((a, b) => b.length - a.length)
    .find((needle) => sectioned.some((page) => includesNeedle([page.section, ...page.tags].join('\n'), needle)));
  if (!bestNeedle) return undefined;
  const group = sectioned.filter((page) => includesNeedle([page.section, ...page.tags].join('\n'), bestNeedle));
  if (group.length === 1) return { kind: 'one', page: group[0] };
  const label = sectionLabel(group.find((page) => includesNeedle(page.section, bestNeedle))?.section || bestNeedle);
  return { kind: 'group', label, pages: group.slice(0, 8) };
}

export function openingLine(lines: string[], title: string): string {
  const picked: string[] = [];
  for (const line of lines) {
    const text = line.replace(/\s+/g, ' ').trim();
    if (text.length < 4 || text === title || text.startsWith('http') || text.startsWith('┌') || text.startsWith('#')) continue;
    if (/^[┌┐└┘│├─┼┬┴┤\s]+$/.test(text)) continue;
    picked.push(text);
    if (picked.length >= 2 || picked.join('').length >= 40) break;
  }
  const text = picked.join('、');
  return text.length > 80 ? `${text.slice(0, 80)}…` : text;
}

export function intranetGuideBody(label: string, pages: { title: string; lead: string; id: string }[]): string {
  const head = `${label || '関連'}のページです。`;
  const lines = pages.map((page) => {
    const lead = page.lead.trim();
    const url = notionUrl(page.id);
    return lead && lead !== page.title ? `${page.title} — ${lead}\n${url}` : `${page.title}\n${url}`;
  });
  return [head, '', ...lines].join('\n');
}

export function intranetFollowUp(titles: string[]): string {
  const employee = titles.some((title) => title.includes('正社員'));
  const partner = titles.some((title) => title.includes('業務委託'));
  if (employee && partner) return '正社員と業務委託で、キットが分かれています。';
  return '';
}

function multiTags(properties: Record<string, any> | undefined): string[] {
  const prop = properties?.['タグ'];
  if (prop?.type !== 'multi_select') return [];
  return (prop.multi_select ?? []).map((item: { name?: string }) => item.name ?? '').filter(Boolean);
}

async function walkSections(
  blockId: string,
  section: string,
  depth: number,
  into: Map<string, IntranetPage>,
): Promise<void> {
  let cursor: string | undefined;
  let current = section;
  do {
    const page = await notion().blocks.children.list({ block_id: blockId, start_cursor: cursor, page_size: 100 });
    for (const block of page.results as NotionBlock[]) {
      const type = block.type ?? '';
      if (type.startsWith('heading')) {
        const text = blockLine(block);
        if (text) current = text;
      }
      if (type === 'child_page' && block.id) {
        const title = String(block.child_page?.title ?? '').trim();
        if (title && !looksSensitive(title)) {
          const key = normNotionId(block.id);
          const existing = into.get(key);
          into.set(key, {
            id: block.id,
            title: title || existing?.title || '',
            section: current,
            tags: existing?.tags ?? [],
          });
        }
      }
      const descend = !!block.has_children && !!block.id && depth < 4
        && (type === 'column_list' || type === 'column' || type === 'synced_block');
      if (descend && block.id) await walkSections(block.id, current, depth + 1, into);
    }
    cursor = page.has_more ? page.next_cursor ?? undefined : undefined;
  } while (cursor);
}

async function collectIntranet(rootId: string): Promise<IntranetPage[]> {
  const placed = new Map<string, IntranetPage>();
  await walkSections(rootId, '', 0, placed);
  try {
    let cursor: string | undefined;
    do {
      const page = await notion().databases.query({ database_id: rootId, start_cursor: cursor, page_size: 100 });
      for (const row of page.results) {
        if (!('properties' in row)) continue;
        const title = titleOf(row).trim();
        if (!title || looksSensitive(title)) continue;
        const key = normNotionId(row.id);
        const tags = multiTags(row.properties as Record<string, any>);
        const existing = placed.get(key);
        if (existing) {
          existing.tags = tags;
          if (!existing.title) existing.title = title;
        } else {
          placed.set(key, { id: row.id, title, section: '', tags });
        }
      }
      cursor = page.has_more ? page.next_cursor ?? undefined : undefined;
    } while (cursor);
  } catch (e) {
    console.error('[qa-intranet]', (e as Error).message);
  }
  return [...placed.values()].filter((page) => page.title);
}

let intranetCache: { at: number; id: string; pages: IntranetPage[] } | undefined;

export async function listIntranetPages(): Promise<IntranetPage[]> {
  const id = intranetPageId();
  const now = Date.now();
  if (intranetCache && intranetCache.id === id && now - intranetCache.at < INTRANET_TTL_MS) return intranetCache.pages;
  const pages = await collectIntranet(id);
  intranetCache = { at: now, id, pages };
  return pages;
}

/** 会話APIへ渡す本文。見出しの一致ではなく、ページの先頭を渡す。 */
export async function intranetSource(page: IntranetPage): Promise<KbEntry | undefined> {
  const lines = await linesOf(page.id, 0);
  const body = lines.map((line) => line.trim()).filter(Boolean).slice(0, 12).join('\n').slice(0, 1200);
  if (!body || looksSensitive(page.title) || looksSensitive(body)) return undefined;
  return {
    id: `page_${normNotionId(page.id)}`,
    title: page.title,
    body,
    tags: page.tags,
    minRole: '社員',
    sensitive: false,
    links: [notionUrl(page.id)],
  };
}

function readableBody(question: string, title: string, lines: string[]): string {
  const excerpt = excerptFor(question, lines);
  if (excerpt && excerpt !== title) return excerpt;
  const lead = openingLine(lines, title);
  return lead || lines.filter(Boolean).slice(0, 4).join('\n');
}

async function entryFromIntranetPage(page: IntranetPage, question: string): Promise<KbEntry | undefined> {
  const lines = await linesOf(page.id, 0);
  const body = readableBody(question, page.title, lines);
  if (!body || looksSensitive(body)) return undefined;
  return {
    id: `page_${normNotionId(page.id)}`,
    title: page.title,
    body,
    tags: page.tags,
    minRole: '社員',
    sensitive: false,
    questions: [question.trim()],
    links: [notionUrl(page.id), ...urlsIn(lines.join('\n'))],
  };
}

async function entryFromIntranetGroup(label: string, pages: IntranetPage[], question: string): Promise<KbEntry | undefined> {
  const detailed = await Promise.all(pages.map(async (page) => {
    const lines = await linesOf(page.id, 0);
    return { title: page.title, id: page.id, lead: openingLine(lines, page.title) };
  }));
  const body = intranetGuideBody(label, detailed);
  if (looksSensitive(body)) return undefined;
  const links = detailed.map((page) => notionUrl(page.id));
  return {
    id: `intranet_${normNotionId(pages[0]?.id ?? label)}`,
    title: label || 'イントラ',
    body,
    tags: [],
    minRole: '社員',
    sensitive: false,
    questions: [question.trim()],
    links,
    followUp: intranetFollowUp(detailed.map((page) => page.title)),
  };
}

async function intranetEntry(question: string): Promise<KbEntry | undefined> {
  try {
    const ranked = rankIntranet(await listIntranetPages(), question);
    if (!ranked) return undefined;
    if (ranked.kind === 'one') return await entryFromIntranetPage(ranked.page, question);
    return await entryFromIntranetGroup(ranked.label, ranked.pages, question);
  } catch (e) {
    console.error('[qa-intranet]', (e as Error).message);
    return undefined;
  }
}

/** 質問に近いページを1件返す。接続が無い、または本文が質問と重ならないときは空。 */
export async function pagesForQuestion(question: string): Promise<KbEntry[]> {
  const q = question.trim();
  if (!notionEnabled() || q.length < 2 || looksSensitive(q)) return [];
  try {
    const finance = await financeEntry(q);
    if (finance) return [finance];
    const intranet = await intranetEntry(q);
    if (intranet) return [intranet];
    const found = await notion().search({
      query: q.slice(0, 100),
      filter: { property: 'object', value: 'page' },
      page_size: 20,
    });
    const excluded = excludedDatabaseIds();
    const candidates: { id: string; title: string; lines: string[] }[] = [];
    for (const result of found.results) {
      if (result.object !== 'page' || !('parent' in result)) continue;
      const parentId = normNotionId(parentDatabaseId(result.parent as NotionParent));
      if (parentId && excluded.has(parentId)) continue;
      const lines = [
        ...propertyLines(result.properties as Record<string, any>),
        ...await linesOf(result.id, 0),
      ];
      candidates.push({ id: result.id, title: titleOf(result), lines });
    }
    const ranked = candidates
      .map((page) => ({ page, body: excerptFor(q, page.lines) }))
      .filter((item) => item.body && !looksSensitive(item.page.title) && !looksSensitive(item.body))
      .sort((a, b) => overlap(q, b.body) - overlap(q, a.body));
    const best = ranked[0];
    if (!best) return [];
    const entry = entryFromPage({ ...best.page, question: q });
    return entry ? [entry] : [];
  } catch (e) {
    console.error('[qa-pages]', (e as Error).message);
    return [];
  }
}
