// 連携サービスの明細を読み、承認された明細だけを仕訳にする。

import { ACCOUNTING_ORIGIN, readError, type MfFetch } from '../intake/mf-client.js';
import type { BranchSide, ConnectedSub, FeedSide, FeedTxn, PastJournal } from './suggest.js';

export type JournalizeRequest = {
  transaction_id: string;
  account_id: string;
  sub_account_id?: string;
  tax_id?: string;
  invoice_kind?: string;
  trade_partner_code?: string;
  department_id?: string;
  remark?: string;
};

export type FeedClient = {
  connected(): Promise<ConnectedSub[]>;
  unjournalized(start: string, end: string): Promise<FeedTxn[]>;
  journals(start: string, end: string): Promise<PastJournal[]>;
  journalize(body: JournalizeRequest): Promise<{ journalId?: string }>;
};

type Row = Record<string, unknown>;

const str = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

function sideFrom(row: unknown): BranchSide | undefined {
  if (!row || typeof row !== 'object') return undefined;
  const r = row as Row;
  const accountId = str(r.account_id);
  const accountName = str(r.account_name);
  if (!accountId || !accountName) return undefined;
  return {
    accountId,
    accountName,
    subAccountId: str(r.sub_account_id),
    subAccountName: str(r.sub_account_name),
    taxId: str(r.tax_id),
    taxName: str(r.tax_name),
    invoiceKind: str(r.invoice_kind),
    tradePartnerCode: str(r.trade_partner_code),
    departmentId: str(r.department_id),
  };
}

export function journalsFrom(body: unknown): PastJournal[] {
  const rows = (body as { journals?: unknown }).journals;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const journal = row as { transaction_date?: unknown; branches?: unknown };
    if (!Array.isArray(journal.branches) || journal.branches.length !== 1) return [];
    const branch = journal.branches[0] as { debitor?: unknown; creditor?: unknown; remark?: unknown };
    const debit = sideFrom(branch.debitor);
    const credit = sideFrom(branch.creditor);
    const date = str(journal.transaction_date);
    const remark = str(branch.remark);
    return debit && credit && date && remark ? [{ date, remark, debit, credit }] : [];
  });
}

export function transactionsFrom(body: unknown): FeedTxn[] {
  const rows = (body as { transactions?: unknown }).transactions;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const r = row as Row;
    const id = str(r.id);
    const date = str(r.date);
    const sub = str(r.connected_sub_account_id);
    const side = r.side === 'INCOME' || r.side === 'EXPENSE' ? (r.side as FeedSide) : undefined;
    if (!id || !date || !sub || !side || typeof r.value !== 'number') return [];
    return [{ id, date, content: str(r.content) ?? '', side, value: r.value, connectedSubAccountId: sub }];
  });
}

export function connectedFrom(body: unknown): ConnectedSub[] {
  const rows = (body as { connected_accounts?: unknown }).connected_accounts;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) => {
    const service = row as { name?: unknown; connected_sub_accounts?: unknown };
    const serviceName = str(service.name) ?? '';
    if (!Array.isArray(service.connected_sub_accounts)) return [];
    return service.connected_sub_accounts.flatMap((sub) => {
      const s = sub as Row;
      const id = str(s.id);
      const accountId = str(s.account_id);
      if (!id || !accountId) return [];
      return [{ id, name: str(s.name) ?? serviceName, serviceName, accountId, subAccountId: str(s.sub_account_id) }];
    });
  });
}

/** 仕訳一覧は会計期間をまたいで取れないので、期間ごとに切る。 */
export function periodRanges(office: unknown, start: string, end: string): Array<{ start: string; end: string }> {
  const periods = (office as { accounting_periods?: unknown }).accounting_periods;
  if (!Array.isArray(periods)) return [];
  return periods.flatMap((period) => {
    const p = period as Row;
    const from = str(p.start_date);
    const to = str(p.end_date);
    if (!from || !to || to < start || from > end) return [];
    return [{ start: from > start ? from : start, end: to < end ? to : end }];
  }).sort((a, b) => a.start.localeCompare(b.start));
}

/** IDはMFが返した形（URLエンコード済み）のまま送る。戻すと + や / を含むIDが通らない。 */
export function journalizeRequest(txnId: string, counter: BranchSide, remark: string): JournalizeRequest {
  return {
    transaction_id: txnId,
    account_id: counter.accountId,
    sub_account_id: counter.subAccountId,
    tax_id: counter.taxId,
    invoice_kind: counter.invoiceKind,
    trade_partner_code: counter.tradePartnerCode,
    department_id: counter.departmentId,
    remark: remark.slice(0, 200),
  };
}

export function createFeedClient(args: { officeCode: string; accessToken: string; fetchImpl?: MfFetch }): FeedClient {
  const fetchImpl = args.fetchImpl ?? fetch;
  const headers = { Authorization: `Bearer ${args.accessToken}`, 'Content-Type': 'application/json' };
  const url = (path: string, params: Record<string, string> = {}) =>
    `${ACCOUNTING_ORIGIN}${path}?${new URLSearchParams({ office_code: args.officeCode, ...params })}`;

  async function getJson(target: string): Promise<unknown> {
    const response = await fetchImpl(target, { headers });
    if (!response.ok) throw new Error(await readError(response));
    return response.json();
  }

  async function paged<T>(path: string, params: Record<string, string>, read: (body: unknown) => T[]): Promise<T[]> {
    const found: T[] = [];
    for (let page = 1; page <= 50; page += 1) {
      const body = await getJson(url(path, { ...params, page: String(page) }));
      found.push(...read(body));
      const total = (body as { metadata?: { total_pages?: number } }).metadata?.total_pages ?? 1;
      if (page >= total) break;
    }
    return found;
  }

  return {
    async connected() {
      return connectedFrom(await getJson(url('/api/v3/connected_accounts')));
    },
    unjournalized(start, end) {
      return paged('/api/v3/transactions', {
        start_date: start,
        end_date: end,
        journalizing_statuses: 'none',
        per_page: '500',
      }, transactionsFrom);
    },
    async journals(start, end) {
      const found: PastJournal[] = [];
      for (const range of periodRanges(await getJson(url('/api/v3/offices')), start, end)) {
        found.push(...await paged('/api/v3/journals', { start_date: range.start, end_date: range.end, per_page: '1000' }, journalsFrom));
      }
      return found;
    },
    async journalize(body) {
      const response = await fetchImpl(url('/api/v3/transactions/journalize'), {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(await readError(response));
      const created = await response.json().catch(() => ({})) as { journal?: { id?: unknown }; id?: unknown; journal_id?: unknown };
      return { journalId: str(created.journal?.id) ?? str(created.journal_id) ?? str(created.id) };
    },
  };
}
