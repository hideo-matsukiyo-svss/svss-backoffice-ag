// 「今後も」で決めた連携明細の科目。過去仕訳の多数決より優先し、これまでと同じ取引として扱う。

import { mfId } from '../intake/estimate-accounts.js';
import { contentKey, type BranchSide, type FeedSide } from './suggest.js';

export type FeedRule = {
  subAccountId: string;
  side: FeedSide;
  key: string;
  counter: BranchSide;
  createdAt: string;
};

export function ruleFor(rules: FeedRule[], subAccountId: string, side: FeedSide, content: string): FeedRule | undefined {
  const key = contentKey(content);
  return rules.find((rule) => mfId(rule.subAccountId) === mfId(subAccountId) && rule.side === side && rule.key === key);
}

export function upsertRule(rules: FeedRule[], rule: Omit<FeedRule, 'key'> & { content: string }): FeedRule[] {
  const key = contentKey(rule.content);
  const next = rules.filter((r) => !(mfId(r.subAccountId) === mfId(rule.subAccountId) && r.side === rule.side && r.key === key));
  return [...next, { subAccountId: rule.subAccountId, side: rule.side, key, counter: rule.counter, createdAt: rule.createdAt }];
}
