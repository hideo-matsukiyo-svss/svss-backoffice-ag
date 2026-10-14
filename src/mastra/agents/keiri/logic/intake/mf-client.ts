// マネーフォワード クラウド会計 API。APIキーはJWTに換えてから使う。
// IDはMFが返した形（URLエンコード済み）のまま送る。戻すと + や / を含むIDが通らない。

import type { AccountMaster } from './estimate-accounts.js';
import { postedJournal, type ListedJournal, type MfJournalRequest } from './mf-journal.js';

const EXCHANGE_URL = 'https://api.biz.moneyforward.com/auth/exchange';
export const ACCOUNTING_ORIGIN = 'https://api-accounting.moneyforward.com';

export type MfFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type AccountingClient = {
  listByMemo(key: string, transactionDate: string): Promise<{ journalId: string; voucherAttached: boolean } | null>;
  postJournal(body: MfJournalRequest): Promise<{ journalId: string }>;
  attachVoucher(journalId: string, fileName: string, bytes: Uint8Array): Promise<void>;
  master(): Promise<AccountMaster>;
};

type TokenResponse = { access_token?: string; expires_in?: number };

export async function exchangeApiKey(apiKey: string, fetchImpl: MfFetch = fetch): Promise<{ accessToken: string; expiresIn: number }> {
  const response = await fetchImpl(EXCHANGE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) throw new Error(`MFのAPIキー交換に失敗しました (${response.status})`);
  const body = await response.json() as TokenResponse;
  if (!body.access_token) throw new Error('MFのアクセストークンがありません');
  return { accessToken: body.access_token, expiresIn: body.expires_in ?? 3600 };
}

function officeQuery(officeCode: string, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({ office_code: officeCode, ...extra });
  return params.toString();
}

export async function readError(response: Response): Promise<string> {
  const text = (await response.text()).replace(/\s+/g, ' ').slice(0, 180);
  return text ? `MFがエラーを返しました (${response.status}) ${text}` : `MFがエラーを返しました (${response.status})`;
}

function listedFrom(body: unknown): ListedJournal[] {
  const journals = (body as { journals?: unknown }).journals;
  if (!Array.isArray(journals)) return [];
  return journals.flatMap((row) => {
    if (!row || typeof row !== 'object') return [];
    const journal = row as { id?: unknown; memo?: unknown; voucher_file_ids?: unknown };
    if (typeof journal.id !== 'string' || !journal.id) return [];
    const files = Array.isArray(journal.voucher_file_ids)
      ? journal.voucher_file_ids.flatMap((file) => {
        if (typeof file === 'string') return [file];
        if (file && typeof file === 'object' && typeof (file as { file_id?: unknown }).file_id === 'string') {
          return [(file as { file_id: string }).file_id];
        }
        return [];
      })
      : [];
    return [{ id: journal.id, memo: typeof journal.memo === 'string' ? journal.memo : undefined, voucherFileIds: files }];
  });
}

export function createAccountingClient(args: {
  officeCode: string;
  accessToken: string;
  fetchImpl?: MfFetch;
}): AccountingClient {
  if (!/^\d{4}-\d{4}$/.test(args.officeCode)) throw new Error('事業者番号は 1234-5678 の形です');
  const fetchImpl = args.fetchImpl ?? fetch;
  const headers = {
    Authorization: `Bearer ${args.accessToken}`,
    'Content-Type': 'application/json',
  };

  async function getJournals(transactionDate: string, page: number): Promise<{ journals: ListedJournal[]; totalPages: number }> {
    const query = officeQuery(args.officeCode, {
      start_date: transactionDate,
      end_date: transactionDate,
      page: String(page),
      per_page: '1000',
    });
    const response = await fetchImpl(`${ACCOUNTING_ORIGIN}/api/v3/journals?${query}`, { headers });
    if (!response.ok) throw new Error(await readError(response));
    const body = await response.json() as { metadata?: { total_pages?: number } };
    return { journals: listedFrom(body), totalPages: body.metadata?.total_pages ?? 1 };
  }

  return {
    async listByMemo(key, transactionDate) {
      const found: ListedJournal[] = [];
      for (let page = 1; page <= 20; page += 1) {
        const batch = await getJournals(transactionDate, page);
        found.push(...batch.journals);
        if (page >= batch.totalPages) break;
      }
      return postedJournal(found, key);
    },
    async postJournal(body) {
      const response = await fetchImpl(`${ACCOUNTING_ORIGIN}/api/v3/journals?${officeQuery(args.officeCode)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      if (response.status !== 201) throw new Error(await readError(response));
      const created = await response.json() as { journal?: { id?: string } };
      const journalId = created.journal?.id;
      if (!journalId) throw new Error('MFの仕訳IDがありません');
      return { journalId };
    },
    async master() {
      const accountsResponse = await fetchImpl(`${ACCOUNTING_ORIGIN}/api/v3/accounts?${officeQuery(args.officeCode)}`, { headers });
      if (!accountsResponse.ok) throw new Error(await readError(accountsResponse));
      const taxesResponse = await fetchImpl(`${ACCOUNTING_ORIGIN}/api/v3/taxes?${officeQuery(args.officeCode)}`, { headers });
      if (!taxesResponse.ok) throw new Error(await readError(taxesResponse));
      const accountsBody = await accountsResponse.json() as { accounts?: unknown[] };
      const taxesBody = await taxesResponse.json() as { taxes?: unknown[] };
      const named = (row: unknown): { name: string; id: string } | undefined => {
        if (!row || typeof row !== 'object') return undefined;
        const record = row as { name?: unknown; id?: unknown; available?: unknown };
        if (record.available === false || typeof record.name !== 'string' || typeof record.id !== 'string') return undefined;
        return { name: record.name, id: record.id };
      };
      return {
        accounts: (accountsBody.accounts ?? []).flatMap((row) => {
          const account = named(row);
          if (!account || !row || typeof row !== 'object') return [];
          const subs = Array.isArray((row as { sub_accounts?: unknown }).sub_accounts)
            ? (row as { sub_accounts: unknown[] }).sub_accounts.flatMap((sub) => {
              const namedSub = named({ ...(typeof sub === 'object' && sub ? sub : {}), available: true });
              return namedSub ? [namedSub] : [];
            })
            : [];
          return [{ ...account, subAccounts: subs }];
        }),
        taxes: (taxesBody.taxes ?? []).flatMap((row) => {
          const tax = named(row);
          return tax ? [tax] : [];
        }),
      };
    },
    async attachVoucher(journalId, fileName, bytes) {
      const response = await fetchImpl(`${ACCOUNTING_ORIGIN}/api/v3/vouchers?${officeQuery(args.officeCode)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          journal_id: journalId,
          voucher_files: [{ file_name: fileName.slice(0, 255), file_data: Buffer.from(bytes).toString('base64') }],
        }),
      });
      if (response.status !== 201) throw new Error(await readError(response));
    },
  };
}
