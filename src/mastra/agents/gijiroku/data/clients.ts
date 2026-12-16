// クライアントマスタ（Notion Clients）。Meeting Notes の「クライアント」relation の先。
// 「別名」「メールドメイン」列があれば使う（カンマ・改行区切り）。無ければ名前だけで照合する。

import { env } from '../../../shared/env.js';
import { notion, notionEnabled } from '../../../shared/notion/client.js';
import type { ClientRecord } from '../logic/classify.js';

export const CLIENTS_DB_DEFAULT = '0d9053f4a3ec4a9d8486f0fd6b0e5e8e';

function plain(rich: { plain_text?: string }[] | undefined): string {
  return (rich ?? []).map((r) => r.plain_text ?? '').join('');
}

function list(s: string): string[] {
  return s.split(/[,、\n]/).map((x) => x.trim()).filter(Boolean);
}

export async function loadClients(): Promise<ClientRecord[]> {
  if (!notionEnabled()) throw new Error('NOTION_TOKEN が未設定のため Clients を読めません');
  const databaseId = env('NOTION_CLIENTS_DB') ?? CLIENTS_DB_DEFAULT;
  const out: ClientRecord[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion().databases.query({ database_id: databaseId, start_cursor: cursor, page_size: 100 });
    for (const page of res.results as { id: string; properties: Record<string, any> }[]) {
      const p = page.properties;
      const name = plain(p['Name']?.title).trim();
      if (!name) continue;
      out.push({
        pageId: page.id,
        name,
        aliases: list(plain(p['別名']?.rich_text)),
        domains: list(plain(p['メールドメイン']?.rich_text)),
      });
    }
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined;
  } while (cursor);
  return out;
}
