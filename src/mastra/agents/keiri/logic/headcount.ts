// 請求書送付の利用人数。ディレクターまたは経理が答えた数を、契約と対象月に結びつける。

import type { BillingContract } from './invoice-send.js';

export type HeadcountAnswer = {
  billingMonth: string;
  contractId: string;
  quantity: number;
  by: string;
  recordedAt: string;
};

export function headcountKey(billingMonth: string, contractId: string): string {
  return `${billingMonth}_${contractId}_headcount`;
}

export function parseQuantity(raw: string): number {
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error(`人数は0以上の整数で指定してください: ${raw}`);
  }
  return Number(raw);
}

export function assertUsageContract(contracts: BillingContract[], contractId: string): BillingContract {
  const contract = contracts.find((item) => item.id === contractId);
  if (!contract) throw new Error(`契約が見つかりません: ${contractId}`);
  if (contract.billingModel !== '従量') {
    throw new Error(`定額契約には人数を記録しません: ${contract.clientName}`);
  }
  return contract;
}

/** 同じ契約の新しい回答で、古い人数を置き換える。 */
export function upsertHeadcount(
  answers: HeadcountAnswer[],
  next: HeadcountAnswer,
): { answers: HeadcountAnswer[]; changed: boolean } {
  const index = answers.findIndex(
    (item) => item.billingMonth === next.billingMonth && item.contractId === next.contractId,
  );
  if (index === -1) return { answers: [...answers, next], changed: true };
  if (answers[index].quantity === next.quantity) return { answers, changed: false };
  const copy = answers.slice();
  copy[index] = next;
  return { answers: copy, changed: true };
}

/** モックの人数に、その月の回答を上書きする。回答がない契約はモックのまま。 */
export function mergeHeadcounts(
  base: Record<string, number>,
  answers: HeadcountAnswer[],
  billingMonth: string,
): Record<string, number> {
  const merged = { ...base };
  for (const answer of answers) {
    if (answer.billingMonth === billingMonth) merged[answer.contractId] = answer.quantity;
  }
  return merged;
}
