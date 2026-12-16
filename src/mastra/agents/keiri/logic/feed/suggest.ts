// 連携明細の仕訳案は、同じ口座・同じ向きの過去仕訳でいちばん多い相手科目にする。MFの学習の代わり。

import { mfId } from '../intake/estimate-accounts.js';

export type FeedSide = 'INCOME' | 'EXPENSE';

export type FeedTxn = {
  id: string;
  date: string;
  content: string;
  side: FeedSide;
  value: number;
  connectedSubAccountId: string;
};

export type ConnectedSub = {
  id: string;
  name: string;
  serviceName: string;
  accountId: string;
  subAccountId?: string;
};

export type BranchSide = {
  accountId: string;
  accountName: string;
  subAccountId?: string;
  subAccountName?: string;
  taxId?: string;
  taxName?: string;
  invoiceKind?: string;
  tradePartnerCode?: string;
  departmentId?: string;
};

export type PastJournal = {
  date: string;
  remark: string;
  debit: BranchSide;
  credit: BranchSide;
};

export type Proposal = {
  counter: BranchSide;
  votes: number;
  total: number;
  basis: '同じ取引内容' | '同じ取引先' | '今後もの指示' | 'Slackの指示';
};

const GENERIC_HEADS = new Set(['振込', '振替', '入金', '出金', '口座振替', 'ATM', 'カード', '利息', '手数料']);

/** 金額・通貨・決済ごとの番号を落とし、毎回同じになる部分だけ残す。デビットの利用は「VISAデビット_加盟店」の形にそろえる。 */
export function contentKey(content: string): string {
  return content
    .normalize('NFKC')
    .toUpperCase()
    .replace(/^VISAデビット利用\s*(?:海外|国内)?\s*/, 'VISAデビット_')
    .replace(/(?:承認番号|TID):\S*/g, ' ')
    .replace(/\d[\d,]*(?:\.\d+)?\s*(?:USD|EUR|JPY|GBP|SGD|AUD|CAD)\b/g, ' ')
    .replace(/\*[A-Z0-9]{4,}/g, ' ')
    .replace(/[A-Z]*\d{5,}[A-Z0-9]*/g, ' ')
    .replace(/\*/g, ' ')
    .replace(/(^|\s)\d+(?=\s|$)/g, ' ')
    .replace(/[-:]+(?=\s|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function segments(content: string): { prefix: string; merchant: string } {
  const key = contentKey(content);
  const cut = key.lastIndexOf('_');
  return cut >= 0 ? { prefix: key.slice(0, cut + 1), merchant: key.slice(cut + 1) } : { prefix: '', merchant: key };
}

/** カード名の後ろの取引先の最初の語。汎用語や短すぎる語では決めない。 */
export function merchantHead(content: string): string | undefined {
  const head = segments(content).merchant.split(/[\s/.,:-]+/).find(Boolean);
  if (!head || head.length < 3 || GENERIC_HEADS.has(head)) return undefined;
  return head;
}

export function headKey(content: string): string | undefined {
  const head = merchantHead(content);
  return head ? segments(content).prefix + head : undefined;
}

function sameId(a: string | undefined, b: string | undefined): boolean {
  return (a ? mfId(a) : '') === (b ? mfId(b) : '');
}

function isConnected(side: BranchSide, sub: ConnectedSub): boolean {
  if (!sameId(side.accountId, sub.accountId)) return false;
  return !sub.subAccountId || sameId(side.subAccountId, sub.subAccountId);
}

/** 出金なら口座は貸方、入金なら借方。その反対側が提案する科目。 */
function counterOf(journal: PastJournal, sub: ConnectedSub, side: FeedSide): BranchSide | undefined {
  if (side === 'EXPENSE') return isConnected(journal.credit, sub) && !isConnected(journal.debit, sub) ? journal.debit : undefined;
  return isConnected(journal.debit, sub) && !isConnected(journal.credit, sub) ? journal.credit : undefined;
}

function vote(rows: Array<{ date: string; counter: BranchSide }>): { counter: BranchSide; votes: number } {
  const tally = new Map<string, { counter: BranchSide; votes: number; latest: string }>();
  for (const row of rows) {
    const c = row.counter;
    const key = [mfId(c.accountId), c.subAccountId ? mfId(c.subAccountId) : '', c.taxId ? mfId(c.taxId) : '', c.invoiceKind ?? ''].join('|');
    const current = tally.get(key);
    if (!current) tally.set(key, { counter: c, votes: 1, latest: row.date });
    else {
      current.votes += 1;
      if (row.date > current.latest) current.latest = row.date;
    }
  }
  const best = [...tally.values()].sort((a, b) => b.votes - a.votes || b.latest.localeCompare(a.latest))[0];
  return { counter: best.counter, votes: best.votes };
}

export type RoutineRule = { minCount: number; minRatio: number };

/** これまでと同じ取引：取引内容が同じ過去仕訳が minCount 件以上あり、minRatio 以上が同じ科目。確認なしで登録してよい。 */
export function isRoutine(proposal: Proposal | undefined, rule: RoutineRule): boolean {
  if (proposal?.basis === '今後もの指示') return true;
  if (!proposal || proposal.basis !== '同じ取引内容') return false;
  return proposal.total >= rule.minCount && proposal.votes / proposal.total >= rule.minRatio;
}

export function suggest(txn: FeedTxn, sub: ConnectedSub, history: PastJournal[]): Proposal | undefined {
  const rows = history.flatMap((journal) => {
    const counter = counterOf(journal, sub, txn.side);
    return counter ? [{ date: journal.date, remark: journal.remark, counter }] : [];
  });
  const exact = rows.filter((row) => contentKey(row.remark) === contentKey(txn.content));
  if (exact.length > 0) return { ...vote(exact), total: exact.length, basis: '同じ取引内容' };
  const head = headKey(txn.content);
  if (!head) return undefined;
  const near = rows.filter((row) => headKey(row.remark) === head);
  if (near.length > 0) return { ...vote(near), total: near.length, basis: '同じ取引先' };
  const merchant = merchantHead(txn.content);
  const anyCard = rows.filter((row) => merchantHead(row.remark) === merchant);
  if (anyCard.length === 0) return undefined;
  return { ...vote(anyCard), total: anyCard.length, basis: '同じ取引先' };
}
