// 質問の理解と返事は Claude に任せる。話してよいか、数字、KBへの書き込みはルールのまま。
// キーが無い、または API が失敗したときは undefined を返し、呼び出し側が規則照合に戻る。

import { env } from '../../../shared/env.js';
import type { AskerRole, KbEntry } from '../data/kb.js';
import { intranetSource, listIntranetPages, pagesForQuestion, sectionLabel, wantsFinance, type IntranetPage } from '../data/notion-pages.js';
import { answerQuestion, type QaResult } from './answer.js';
import { looksSensitive, roleAllowed } from './disclosure.js';

const DEFAULT_MODEL = 'claude-haiku-4-5';

type MessageResponse = {
  content?: { type?: string; text?: string }[];
};

export type ConverseDeps = {
  fetchImpl?: typeof fetch;
  apiKey?: string;
  listPages?: () => Promise<IntranetPage[]>;
  readPage?: (page: IntranetPage) => Promise<KbEntry | undefined>;
  financePages?: (question: string) => Promise<KbEntry[]>;
};

export function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced?.[1] ?? text;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end < start) return undefined;
  try {
    const value = JSON.parse(raw.slice(start, end + 1)) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** 選べた id。JSON でなければ undefined。空配列は「該当なし」。 */
export function parseSelectedIds(text: string): string[] | undefined {
  const json = parseJsonObject(text);
  if (!json || !Array.isArray(json.ids)) return undefined;
  return json.ids.filter((id): id is string => typeof id === 'string').slice(0, 3);
}

export function parseComposedReply(text: string): { enough: boolean; text: string } | undefined {
  const json = parseJsonObject(text);
  if (!json || typeof json.enough !== 'boolean') return undefined;
  return { enough: json.enough, text: typeof json.text === 'string' ? json.text.trim() : '' };
}

/** 金額と4桁以上の数字は、返事にそのまま残っていること。 */
export function keepsFigures(source: string, reply: string): boolean {
  const figures = source.match(/¥[\d,]+|\d{4,}/g) ?? [];
  return figures.every((figure) => reply.includes(figure));
}

function catalogOf(faq: KbEntry[], pages: IntranetPage[]): string {
  const lines = [
    ...faq.filter((entry) => !entry.sensitive).map((entry) => `faq:${entry.id}\t${entry.title}\t${entry.tags.join('、')}`),
    ...pages.map((page) => `page:${page.id.replace(/-/g, '')}\t${sectionLabel(page.section)}\t${page.title}\t${page.tags.join('、')}`),
  ];
  return lines.slice(0, 80).join('\n');
}

function findPage(pages: IntranetPage[], id: string): IntranetPage | undefined {
  const key = id.replace(/^page:/, '').replace(/-/g, '').toLowerCase();
  return pages.find((page) => page.id.replace(/-/g, '').toLowerCase() === key);
}

async function claude(system: string, user: string, maxTokens: number, apiKey: string, fetchImpl: typeof fetch): Promise<string> {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: env('ANTHROPIC_MODEL') ?? DEFAULT_MODEL,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}`);
  const json = (await res.json()) as MessageResponse;
  return json.content?.find((block) => block.type === 'text')?.text?.trim() ?? '';
}

function fromSources(question: string, asker: AskerRole, sources: KbEntry[]): QaResult {
  const keyed = sources.map((entry) => ({ ...entry, questions: [question.trim()] }));
  return answerQuestion(question, asker, keyed);
}

async function composeFrom(
  question: string,
  asker: AskerRole,
  sources: KbEntry[],
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<QaResult> {
  const allowed = sources.filter((entry) => roleAllowed(asker, entry) && !looksSensitive(entry.body));
  if (allowed.length === 0) return fromSources(question, asker, sources);
  const packed = allowed.map((entry) => (
    `タイトル: ${entry.title}\n本文:\n${entry.body}\nURL: ${(entry.links ?? []).join(' ')}`
  )).join('\n\n');
  let raw = '';
  try {
    raw = await claude(
      '社内の同僚へ、丁寧で短い返事を書く。見出しや箇条書きの説明にはしない。根拠にある事実だけを使い、数字は変えない。根拠が質問に足りなければ enough を false にする。足りるときは text に返事を書く。続きで聞きそうなことを一文足すか、根拠の URL を入れる。JSON だけ返す。',
      `質問: ${question}\n\n根拠:\n${packed}`,
      400,
      apiKey,
      fetchImpl,
    );
  } catch (e) {
    console.error('[qa-converse]', (e as Error).message);
    return fromSources(question, asker, allowed);
  }
  const reply = parseComposedReply(raw);
  if (!reply || (reply.enough && !reply.text)) return fromSources(question, asker, allowed);
  if (!reply.enough) return answerQuestion(question, asker, []);
  const sourceText = allowed.map((entry) => entry.body).join('\n');
  if (!keepsFigures(sourceText, reply.text)) return fromSources(question, asker, allowed);
  const first = allowed[0];
  return {
    outcome: '回答',
    question,
    asker,
    text: reply.text,
    sourceId: `converse_${first.id}`,
    sourceTitle: first.title,
    sourceBody: sourceText,
    links: [...new Set(allowed.flatMap((entry) => entry.links ?? []))],
  };
}

/** API で質問を理解して返事を作る。使えないときは undefined。 */
export async function prepareQaAnswer(
  question: string,
  asker: AskerRole,
  faq: KbEntry[],
  deps: ConverseDeps = {},
): Promise<QaResult | undefined> {
  const q = question.trim();
  if (!q || looksSensitive(q)) return undefined;
  const apiKey = deps.apiKey ?? env('ANTHROPIC_API_KEY');
  if (!apiKey) return undefined;
  const fetchImpl = deps.fetchImpl ?? fetch;

  try {
    if (wantsFinance(q)) {
      const found = await (deps.financePages ?? pagesForQuestion)(q);
      if (!found[0]) return undefined;
      return await composeFrom(q, asker, found, apiKey, fetchImpl);
    }

    const exact = faq.find((entry) => entry.questions?.some((item) => item.normalize('NFKC').toLowerCase() === q.normalize('NFKC').toLowerCase()));
    if (exact) return await composeFrom(q, asker, [exact], apiKey, fetchImpl);

    const pages = await (deps.listPages ?? listIntranetPages)();
    const selected = parseSelectedIds(await claude(
      '社内の目次から、質問に答える id を最大3つ選ぶ。質問の言い回しがページ名と違っても、話題が同じなら選ぶ。近いものが無ければ ids は空にする。一覧に無い id は返さない。JSON だけ返す。{"ids":["..."]}',
      `質問: ${q}\n\n目次:\n${catalogOf(faq, pages)}`,
      200,
      apiKey,
      fetchImpl,
    ));
    if (!selected) return undefined;
    if (selected.length === 0) return answerQuestion(q, asker, []);

    const readPage = deps.readPage ?? intranetSource;
    const sources: KbEntry[] = [];
    for (const id of selected) {
      if (id.startsWith('faq:')) {
        const entry = faq.find((item) => item.id === id.slice(4));
        if (entry) sources.push(entry);
        continue;
      }
      const page = findPage(pages, id);
      if (!page) continue;
      const entry = await readPage(page);
      if (entry) sources.push(entry);
    }
    if (sources.length === 0) return undefined;
    return await composeFrom(q, asker, sources, apiKey, fetchImpl);
  } catch (e) {
    console.error('[qa-converse]', (e as Error).message);
    return undefined;
  }
}
