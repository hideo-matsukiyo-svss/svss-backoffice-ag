import fs from 'node:fs';
import path from 'node:path';
import { writeGold } from '../../../shared/gold/writer.js';
import { MOCK_HEADCOUNTS } from '../data/contracts.mock.js';
import {
  headcountKey,
  mergeHeadcounts,
  upsertHeadcount,
  type HeadcountAnswer,
} from '../logic/headcount.js';

const DEFAULT_FILE = path.resolve('.data/headcounts.json');

export function headcountFile(file = process.env.HEADCOUNT_FILE): string {
  return file ? path.resolve(file) : DEFAULT_FILE;
}

export function readHeadcounts(file = headcountFile()): HeadcountAnswer[] {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as HeadcountAnswer[];
  } catch {
    return [];
  }
}

export async function recordHeadcount(
  answer: HeadcountAnswer,
  file = headcountFile(),
): Promise<{ changed: boolean; recorded: boolean }> {
  const current = readHeadcounts(file);
  const next = upsertHeadcount(current, answer);
  if (next.changed) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next.answers, null, 2));
  }
  const { recorded } = await writeGold({
    id: `${headcountKey(answer.billingMonth, answer.contractId)}_${answer.quantity}`,
    title: `請求送付 人数回答 ${answer.contractId}（${answer.billingMonth}）`,
    domain: '経理',
    judgmentKind: '型4(機械)',
    detection: '検知',
    triage: '自動OK',
    severity: '記録',
    rationale: `${answer.by} が ${answer.billingMonth} の ${answer.contractId} を ${answer.quantity} と回答`,
    memo: String(answer.quantity),
    decidedAt: answer.recordedAt,
  });
  return { changed: next.changed, recorded };
}

/** その月の回答でモック人数を上書きした表。回答ファイルが空ならモックのまま。 */
export function loadHeadcounts(billingMonth: string, file = headcountFile()): Record<string, number> {
  return mergeHeadcounts(MOCK_HEADCOUNTS, readHeadcounts(file), billingMonth);
}
