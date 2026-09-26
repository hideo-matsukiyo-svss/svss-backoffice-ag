// 回答の根拠は Notion の Q&A_FAQ。未接続のときだけコード内の種KBを使う。

import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../../shared/env.js';
import { notion, notionEnabled } from '../../../shared/notion/client.js';
import { KB, type AskerRole, type KbEntry } from './kb.js';

const FILE = path.resolve('.data/qa-kb.json');
const ROLES: AskerRole[] = ['ゲスト', 'BP', '社員', 'ディレクター', '経理', '法務'];

export function qaDbId(): string {
  return env('NOTION_QA_DB') ?? '';
}

export function mergeKb(seed: KbEntry[], learned: KbEntry[]): KbEntry[] {
  const map = new Map(seed.map((entry) => [entry.id, entry]));
  for (const entry of learned) {
    if (!entry.id.startsWith('learned_')) continue;
    map.set(entry.id, entry);
  }
  return [...map.values()];
}

/** Notion の行を正にし、人が承認したローカル回答で上書きする。 */
export function kbFromNotion(rows: KbEntry[], learned: KbEntry[]): KbEntry[] {
  const map = new Map(rows.map((entry) => [entry.id, entry]));
  for (const entry of learned) map.set(entry.id, entry);
  return [...map.values()];
}

function readLocal(): KbEntry[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8')) as KbEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocal(entries: KbEntry[]) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(entries, null, 2));
}

function roleOf(name: string | undefined): AskerRole {
  if (name === '業務委託') return 'BP';
  if (name === '正社員') return '社員';
  return ROLES.includes(name as AskerRole) ? (name as AskerRole) : '社員';
}

function notionRole(role: AskerRole): string {
  if (role === 'ゲスト') return 'ゲスト';
  if (role === 'BP') return '業務委託';
  return '正社員';
}

function plain(rich: { plain_text?: string }[] | undefined): string {
  return (rich ?? []).map((item) => item.plain_text ?? '').join('');
}

export function entryFromNotionPage(page: { id: string; properties: Record<string, any> }): KbEntry | undefined {
  const props = page.properties;
  const title = plain(props['Question']?.title) || plain(props['質問']?.title);
  const body = plain(props['Answer']?.rich_text) || plain(props['回答']?.rich_text);
  if (!title || !body) return undefined;
  const key = plain(props['冪等キー']?.rich_text);
  const tags = (plain(props['Tags']?.rich_text) || plain(props['タグ']?.rich_text))
    .split(/[,、]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length >= 2);
  const roleName = props['Roles']?.select?.name ?? props['最低ロール']?.select?.name;
  return {
    id: key || `notion_${page.id.replace(/-/g, '')}`,
    title,
    body,
    tags,
    minRole: roleOf(roleName),
    sensitive: false,
    questions: [title],
    links: [`https://www.notion.so/${page.id.replace(/-/g, '')}`],
  };
}

async function loadNotion(): Promise<KbEntry[]> {
  const databaseId = qaDbId();
  if (!notionEnabled() || !databaseId) return [];
  const found: KbEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await notion().databases.query({
      database_id: databaseId,
      start_cursor: cursor,
      page_size: 100,
    });
    for (const row of page.results) {
      if (!('properties' in row)) continue;
      const entry = entryFromNotionPage(row as { id: string; properties: Record<string, any> });
      if (entry) found.push(entry);
    }
    cursor = page.has_more ? page.next_cursor ?? undefined : undefined;
  } while (cursor);
  return found;
}

export async function loadKb(): Promise<KbEntry[]> {
  const local = readLocal();
  if (!notionEnabled() || !qaDbId()) return mergeKb(KB, local);
  try {
    return kbFromNotion(await loadNotion(), local);
  } catch (e) {
    console.error('[qa-kb] Notion読取に失敗。コード内のKBを使います。', (e as Error).message);
    return mergeKb(KB, local);
  }
}

function propertiesOf(entry: KbEntry): Record<string, unknown> {
  return {
    Question: { title: [{ text: { content: entry.title } }] },
    Answer: { rich_text: [{ text: { content: entry.body.slice(0, 1900) } }] },
    Tags: { rich_text: [{ text: { content: entry.tags.join(', ').slice(0, 1900) } }] },
    Roles: { select: { name: notionRole(entry.minRole) } },
    冪等キー: { rich_text: [{ text: { content: entry.id } }] },
  };
}

async function upsertNotion(entry: KbEntry): Promise<void> {
  const databaseId = qaDbId();
  const found = await notion().databases.query({
    database_id: databaseId,
    filter: { property: '冪等キー', rich_text: { equals: entry.id } },
    page_size: 1,
  });
  const existing = found.results[0];
  if (existing) {
    await notion().pages.update({ page_id: existing.id, properties: propertiesOf(entry) as any });
    return;
  }
  await notion().pages.create({
    parent: { database_id: databaseId },
    properties: propertiesOf(entry) as any,
  });
}

/** 承認済みの1件を保存する。同じ質問は文面を上書きする。 */
export async function saveLearned(entry: KbEntry): Promise<{ saved: boolean; note: string }> {
  const local = readLocal().filter((item) => item.id !== entry.id);
  local.push(entry);
  writeLocal(local);
  if (!notionEnabled() || !qaDbId()) return { saved: true, note: 'local' };
  try {
    await upsertNotion(entry);
    return { saved: true, note: 'notion' };
  } catch (e) {
    return { saved: true, note: `local（Notion失敗: ${(e as Error).message}）` };
  }
}
