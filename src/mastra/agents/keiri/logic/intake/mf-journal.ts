// クラウド会計の postJournals に渡す形。科目IDが無いものは作らない。

export type MfInvoiceKind =
  | 'INVOICE_KIND_NOT_TARGET'
  | 'INVOICE_KIND_QUALIFIED'
  | 'INVOICE_KIND_UNQUALIFIED_80'
  | 'INVOICE_KIND_UNQUALIFIED_70'
  | 'INVOICE_KIND_UNQUALIFIED_50'
  | 'INVOICE_KIND_UNQUALIFIED_30'
  | 'INVOICE_KIND_UNQUALIFIED';

export type MfJournalSide = {
  accountId: string;
  taxId: string;
  amount: number;
  invoiceKind: MfInvoiceKind;
  subAccountId?: string;
};

export type MfJournalDraft = {
  transactionDate: string;
  remark: string;
  debit: MfJournalSide;
  credit: MfJournalSide;
};

export type MfJournalRequest = {
  journal: {
    transaction_date: string;
    journal_type: 'journal_entry';
    memo: string;
    branches: Array<{
      remark: string;
      debitor: {
        account_id: string;
        tax_id: string;
        value: number;
        invoice_kind: MfInvoiceKind;
        sub_account_id?: string;
      };
      creditor: {
        account_id: string;
        tax_id: string;
        value: number;
        invoice_kind: MfInvoiceKind;
        sub_account_id?: string;
      };
    }>;
  };
};

export function journalMemo(key: string): string {
  const memo = `keiri:${key}`;
  if (memo.length > 200) throw new Error('冪等キーが長すぎます');
  return memo;
}

function requireSide(side: MfJournalSide, label: string): void {
  if (!side.accountId.trim() || !side.taxId.trim()) throw new Error(`${label}の科目IDがありません`);
  if (!Number.isInteger(side.amount) || side.amount <= 0) throw new Error(`${label}の金額がありません`);
}

export function buildJournalRequest(key: string, draft: MfJournalDraft): MfJournalRequest {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.transactionDate)) throw new Error('取引日がありません');
  requireSide(draft.debit, '借方');
  requireSide(draft.credit, '貸方');
  if (draft.debit.amount !== draft.credit.amount) throw new Error('貸借が一致しません');
  const remark = draft.remark.trim();
  if (!remark) throw new Error('摘要がありません');
  const side = (value: MfJournalSide) => ({
    account_id: value.accountId,
    tax_id: value.taxId,
    value: value.amount,
    invoice_kind: value.invoiceKind,
    ...(value.subAccountId ? { sub_account_id: value.subAccountId } : {}),
  });
  return {
    journal: {
      transaction_date: draft.transactionDate,
      journal_type: 'journal_entry',
      memo: journalMemo(key),
      branches: [{ remark, debitor: side(draft.debit), creditor: side(draft.credit) }],
    },
  };
}

export type ListedJournal = {
  id: string;
  memo?: string;
  voucherFileIds: string[];
};

export function postedJournal(journals: ListedJournal[], key: string): { journalId: string; voucherAttached: boolean } | null {
  const memo = journalMemo(key);
  const hit = journals.find((journal) => journal.memo === memo);
  if (!hit?.id) return null;
  return { journalId: hit.id, voucherAttached: hit.voucherFileIds.length > 0 };
}
