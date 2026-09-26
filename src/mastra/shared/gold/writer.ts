// Gold(判断ログ)の共通書き込みI/F。
// 冪等キーで重複チェックし、同じ判断は二重に書かない。
// 領域（経理/法務）や文面の組み立ては、呼ぶ側の部門AGが決める。

import fs from 'node:fs';
import path from 'node:path';
import { notionEnabled, notion, GOLD_DB } from '../notion/client.js';

export type GoldRecord = {
  id: string;            // 冪等キー
  title: string;         // Notion タイトル「判断」
  domain: string;        // 領域セレクト（経理 / 法務 等）
  judgmentKind: string;  // 判定型（型4(機械) 等）
  detection: string;     // 検知結果
  triage: string;        // トリアージ
  severity: string;      // 重要度
  status?: string | null;
  rationale: string;     // 根拠
  memo: string;
  decidedAt?: string;    // ISO
};

const FILE = path.resolve('.data/judgment-log.json');

function readMock(): GoldRecord[] {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8')) as GoldRecord[];
  } catch {
    return [];
  }
}

function writeMock(all: GoldRecord[]) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(all, null, 2));
}

async function notionHas(id: string): Promise<boolean> {
  const found = await notion().databases.query({
    database_id: GOLD_DB,
    filter: { property: '冪等キー', rich_text: { equals: id } },
    page_size: 1,
  });
  return found.results.length > 0;
}

/** 同じ冪等キーが既にあるか。Drive 書き込み前の二重格納防止に使う。 */
export async function goldExists(id: string): Promise<boolean> {
  if (!notionEnabled() || !GOLD_DB) {
    return readMock().some((e) => e.id === id);
  }
  return notionHas(id);
}

/** Gold へ冪等に1件書く。既にあれば recorded=false。 */
export async function writeGold(
  record: GoldRecord,
): Promise<{ recorded: boolean; record: GoldRecord }> {
  if (!notionEnabled() || !GOLD_DB) {
    const all = readMock();
    if (all.some((e) => e.id === record.id)) return { recorded: false, record };
    all.push(record);
    writeMock(all);
    return { recorded: true, record };
  }

  if (await notionHas(record.id)) return { recorded: false, record };

  const properties: any = {
    判断: { title: [{ text: { content: record.title } }] },
    冪等キー: { rich_text: [{ text: { content: record.id } }] },
    領域: { select: { name: record.domain } },
    判定型: { select: { name: record.judgmentKind } },
    検知結果: { select: { name: record.detection } },
    トリアージ: { select: { name: record.triage } },
    重要度: { select: { name: record.severity } },
    根拠: { rich_text: [{ text: { content: record.rationale } }] },
    メモ: { rich_text: [{ text: { content: record.memo } }] },
    判定日: { date: { start: (record.decidedAt || '').slice(0, 10) || undefined } },
  };
  if (record.status) properties['ステータス'] = { select: { name: record.status } };

  await notion().pages.create({ parent: { database_id: GOLD_DB }, properties });
  return { recorded: true, record };
}

/** 記録済みの判断を読む（確認用） */
export async function listGold(): Promise<GoldRecord[]> {
  if (!notionEnabled() || !GOLD_DB) return readMock();
  const res = await notion().databases.query({ database_id: GOLD_DB, page_size: 100 });
  return res.results.map((p: any): GoldRecord => ({
    id: p.properties['冪等キー']?.rich_text?.[0]?.plain_text ?? p.id,
    title: p.properties['判断']?.title?.[0]?.plain_text ?? '',
    domain: p.properties['領域']?.select?.name ?? '',
    judgmentKind: p.properties['判定型']?.select?.name ?? '',
    detection: p.properties['検知結果']?.select?.name ?? '',
    triage: p.properties['トリアージ']?.select?.name ?? '',
    severity: p.properties['重要度']?.select?.name ?? '',
    rationale: p.properties['根拠']?.rich_text?.[0]?.plain_text ?? '',
    memo: p.properties['メモ']?.rich_text?.[0]?.plain_text ?? '',
    decidedAt: p.properties['判定日']?.date?.start ?? '',
  }));
}
