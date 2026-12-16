// 登録済みの仕訳を直す。MF の更新は送らなかった項目を消すので、いまの仕訳を読み、片側だけ差し替えて全部送る。
// 送ったあと読み直し、借方・貸方の税込合計が変わっていないことを確かめる。

import { ACCOUNTING_ORIGIN, readError, type MfFetch } from '../intake/mf-client.js';

export type SideKey = 'debitor' | 'creditor';

export type SidePatch = {
  accountId?: string;
  subAccountId?: string | null;
  taxId?: string;
  invoiceKind?: string;
  remark?: string;
};

type ApiSide = {
  account_id?: string;
  sub_account_id?: string | null;
  tax_id?: string | null;
  invoice_kind?: string | null;
  department_id?: string | null;
  trade_partner_code?: string | null;
  value?: number;
  tax_value?: number;
};

type ApiJournal = {
  id: string;
  transaction_date: string;
  journal_type?: string;
  memo?: string | null;
  tags?: string[] | null;
  branches: Array<{ remark?: string | null; debitor: ApiSide; creditor: ApiSide }>;
};

export type JournalEditor = {
  get(journalId: string): Promise<ApiJournal>;
  put(journalId: string, body: unknown): Promise<void>;
};

export function createJournalEditor(args: { officeCode: string; accessToken: string; fetchImpl?: MfFetch }): JournalEditor {
  const fetchImpl = args.fetchImpl ?? fetch;
  const headers = { Authorization: `Bearer ${args.accessToken}`, 'Content-Type': 'application/json' };
  const url = (id: string) => `${ACCOUNTING_ORIGIN}/api/v3/journals/${id}?office_code=${args.officeCode}`;
  return {
    async get(journalId) {
      const response = await fetchImpl(url(journalId), { headers });
      if (!response.ok) throw new Error(await readError(response));
      return ((await response.json()) as { journal: ApiJournal }).journal;
    },
    async put(journalId, body) {
      const response = await fetchImpl(url(journalId), { method: 'PUT', headers, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(await readError(response));
    },
  };
}

const gross = (side: ApiSide) => (side.value ?? 0) + (side.tax_value ?? 0);

function sideBody(side: ApiSide): Record<string, unknown> {
  const body: Record<string, unknown> = { account_id: side.account_id, value: gross(side) };
  if (side.sub_account_id) body.sub_account_id = side.sub_account_id;
  if (side.tax_id) body.tax_id = side.tax_id;
  if (side.invoice_kind) body.invoice_kind = side.invoice_kind;
  if (side.department_id) body.department_id = side.department_id;
  if (side.trade_partner_code) body.trade_partner_code = side.trade_partner_code;
  return body;
}

/** 片側だけ差し替えた更新リクエスト。金額は税込で送る。 */
export function updateBody(journal: ApiJournal, key: SideKey, patch: SidePatch): unknown {
  if (journal.branches.length !== 1) throw new Error('複数行の仕訳は、MFの画面で直してください');
  const branch = journal.branches[0];
  const target: ApiSide = { ...branch[key] };
  if (patch.accountId) {
    if (patch.accountId !== target.account_id) target.sub_account_id = null;
    target.account_id = patch.accountId;
  }
  if (patch.subAccountId !== undefined) target.sub_account_id = patch.subAccountId;
  if (patch.taxId) target.tax_id = patch.taxId;
  if (patch.invoiceKind) target.invoice_kind = patch.invoiceKind;
  const other: SideKey = key === 'debitor' ? 'creditor' : 'debitor';
  return {
    journal: {
      transaction_date: journal.transaction_date,
      journal_type: journal.journal_type ?? 'journal_entry',
      memo: journal.memo ?? '',
      tags: journal.tags ?? [],
      branches: [{
        remark: patch.remark ?? branch.remark ?? '',
        [key]: sideBody(target),
        [other]: sideBody(branch[other]),
      }],
    },
  };
}

export async function editJournal(editor: JournalEditor, journalId: string, key: SideKey, patch: SidePatch): Promise<void> {
  const before = await editor.get(journalId);
  await editor.put(journalId, updateBody(before, key, patch));
  const after = await editor.get(journalId);
  const total = (j: ApiJournal) => j.branches.reduce((sum, b) => sum + gross(b.debitor), 0);
  if (total(after) !== total(before)) {
    throw new Error(`直しましたが、金額が ${total(before)}円 から ${total(after)}円 に変わりました。MFの画面で確認してください`);
  }
}
