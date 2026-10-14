// 摘要とファイル名から、未払の費用仕訳の科目を決める。決まらないものは空のままにする。

import type { MfInvoiceKind, MfJournalDraft } from './mf-journal.js';
import type { QualifiedMark } from './invoice-fields.js';

export type NamedId = { name: string; id: string };

export type AccountMaster = {
  accounts: Array<NamedId & { subAccounts: NamedId[] }>;
  taxes: NamedId[];
};

const DEBIT_RULES: Array<{ words: string[]; account: string; tax: string }> = [
  { words: ['業務委託'], account: '業務委託料', tax: '課税仕入 10%' },
  { words: ['通信費', '通信', 'サーバー'], account: '通信費', tax: '課税仕入 10%' },
  { words: ['旅費', '交通費', 'タクシー', '新幹線'], account: '旅費交通費', tax: '課税仕入 10%' },
  { words: ['接待', '交際'], account: '接待交際費', tax: '課税仕入 10%' },
  { words: ['地代', '家賃'], account: '地代家賃', tax: '課税仕入 10%' },
  { words: ['支払報酬', '顧問料', '顧問'], account: '支払報酬', tax: '課税仕入 10%' },
];

export const UNPAID_CREDIT = { account: '未払費用', tax: '対象外' };

export type AccountGuess = {
  debitAccount: string;
  debitTax: string;
  creditAccount: string;
  creditTax: string;
  subAccount?: NamedId;
  ambiguousSubs: string[];
};

function compact(value: string): string {
  return value.normalize('NFKC').replace(/[\s\u3000]/g, '').toLowerCase();
}

export function guessDebit(text: string): { account: string; tax: string } | undefined {
  const source = compact(text);
  return DEBIT_RULES.find((rule) => rule.words.some((word) => source.includes(compact(word))));
}

export function matchSubAccount(subs: NamedId[], text: string): { picked?: NamedId; ambiguous: string[] } {
  const source = compact(text);
  const hits = new Map<string, NamedId>();
  for (const sub of subs) {
    const name = compact(sub.name);
    if (name.length < 2 || !source.includes(name)) continue;
    const current = hits.get(name);
    if (!current || name.length > compact(current.name).length) hits.set(name, sub);
  }
  const ranked = [...hits.values()].sort((left, right) => compact(right.name).length - compact(left.name).length);
  if (ranked.length === 0) return { ambiguous: [] };
  const longest = compact(ranked[0].name).length;
  const top = ranked.filter((sub) => compact(sub.name).length === longest);
  if (top.length > 1) return { ambiguous: top.map((sub) => sub.name) };
  return { picked: top[0], ambiguous: [] };
}

export function guessAccounts(args: { description?: string; fileLabel: string; subAccounts: NamedId[] }): AccountGuess | undefined {
  const text = `${args.fileLabel}\n${args.description ?? ''}`;
  const debit = guessDebit(text);
  if (!debit) return undefined;
  const sub = matchSubAccount(args.subAccounts, text);
  return {
    debitAccount: debit.account,
    debitTax: debit.tax,
    creditAccount: UNPAID_CREDIT.account,
    creditTax: UNPAID_CREDIT.tax,
    subAccount: sub.picked,
    ambiguousSubs: sub.ambiguous,
  };
}

function idOf(rows: NamedId[], name: string): string | undefined {
  return rows.find((row) => row.name === name)?.id;
}

function invoiceKind(qualified: QualifiedMark): MfInvoiceKind | undefined {
  if (qualified === 'あり') return 'INVOICE_KIND_QUALIFIED';
  if (qualified === 'なし') return 'INVOICE_KIND_UNQUALIFIED';
  return undefined;
}

export function draftFromGuess(args: {
  guess: AccountGuess;
  master: AccountMaster;
  transactionDate: string;
  amount: number;
  remark: string;
  qualified: QualifiedMark;
}): MfJournalDraft | undefined {
  if (!args.guess.subAccount || args.guess.ambiguousSubs.length > 0) return undefined;
  const kind = invoiceKind(args.qualified);
  if (!kind) return undefined;
  const debit = args.master.accounts.find((account) => account.name === args.guess.debitAccount);
  const credit = args.master.accounts.find((account) => account.name === args.guess.creditAccount);
  const debitTax = idOf(args.master.taxes, args.guess.debitTax);
  const creditTax = idOf(args.master.taxes, args.guess.creditTax);
  if (!debit || !credit || !debitTax || !creditTax) return undefined;
  return {
    transactionDate: args.transactionDate,
    remark: args.remark,
    debit: { accountId: debit.id, taxId: debitTax, amount: args.amount, invoiceKind: kind },
    credit: {
      accountId: credit.id,
      taxId: creditTax,
      amount: args.amount,
      invoiceKind: 'INVOICE_KIND_NOT_TARGET',
      subAccountId: args.guess.subAccount.id,
    },
  };
}

export function mfId(id: string): string {
  if (!id.includes('%')) return id;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}
