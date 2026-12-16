// MF の勘定科目・補助科目・税区分。名前は MF に実在するものだけを ID に変える。

import { ACCOUNTING_ORIGIN, readError, type MfFetch } from '../intake/mf-client.js';

export type MasterAccount = { id: string; name: string; kana?: string; taxId?: string; subs: Array<{ id: string; name: string }> };
export type MasterTax = { id: string; name: string; short?: string };
export type Master = { accounts: MasterAccount[]; taxes: MasterTax[] };

export type Resolved<T> = { ok: true; value: T } | { ok: false; reason: string };

const str = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

export function masterFrom(accountsBody: unknown, taxesBody: unknown): Master {
  const accounts = ((accountsBody as { accounts?: unknown[] }).accounts ?? []).flatMap((row) => {
    const r = row as Record<string, unknown>;
    const id = str(r.id);
    const name = str(r.name);
    if (!id || !name || r.available === false) return [];
    const subs = Array.isArray(r.sub_accounts)
      ? r.sub_accounts.flatMap((sub) => {
        const s = sub as Record<string, unknown>;
        const subId = str(s.id);
        const subName = str(s.name);
        return subId && subName ? [{ id: subId, name: subName }] : [];
      })
      : [];
    return [{ id, name, kana: str(r.search_key), taxId: str(r.tax_id), subs }];
  });
  const taxes = ((taxesBody as { taxes?: unknown[] }).taxes ?? []).flatMap((row) => {
    const r = row as Record<string, unknown>;
    const id = str(r.id);
    const name = str(r.name);
    if (!id || !name || r.available === false) return [];
    return [{ id, name, short: str(r.abbreviation) }];
  });
  return { accounts, taxes };
}

export async function loadMaster(args: { officeCode: string; accessToken: string; fetchImpl?: MfFetch }): Promise<Master> {
  const fetchImpl = args.fetchImpl ?? fetch;
  const headers = { Authorization: `Bearer ${args.accessToken}` };
  const get = async (path: string) => {
    const response = await fetchImpl(`${ACCOUNTING_ORIGIN}${path}?office_code=${args.officeCode}`, { headers });
    if (!response.ok) throw new Error(await readError(response));
    return response.json();
  };
  return masterFrom(await get('/api/v3/accounts'), await get('/api/v3/taxes'));
}

/** 全角半角・空白・中黒の違いだけを無視して比べる。 */
export function norm(value: string): string {
  return value.normalize('NFKC').replace(/[\s・]/g, '').toLowerCase();
}

function near(names: string[], wanted: string): string {
  const w = norm(wanted);
  const hits = names.filter((name) => norm(name).includes(w) || w.includes(norm(name))).slice(0, 5);
  return hits.length ? `近いもの：${hits.join('、')}` : '';
}

export function resolveAccount(master: Master, wanted: string): Resolved<MasterAccount> {
  const w = norm(wanted);
  const hit = master.accounts.find((a) => norm(a.name) === w || (a.kana && norm(a.kana) === w));
  if (hit) return { ok: true, value: hit };
  return { ok: false, reason: `勘定科目「${wanted}」はMFにありません。${near(master.accounts.map((a) => a.name), wanted)}` };
}

export function resolveSub(account: MasterAccount, wanted: string): Resolved<{ id: string; name: string }> {
  const w = norm(wanted);
  const hit = account.subs.find((s) => norm(s.name) === w) ?? (() => {
    const partial = account.subs.filter((s) => norm(s.name).includes(w));
    return partial.length === 1 ? partial[0] : undefined;
  })();
  if (hit) return { ok: true, value: hit };
  return { ok: false, reason: `${account.name}の補助科目「${wanted}」はMFにありません。${near(account.subs.map((s) => s.name), wanted)}` };
}

export function resolveTax(master: Master, wanted: string): Resolved<MasterTax> {
  const w = norm(wanted);
  const hit = master.taxes.find((t) => norm(t.name) === w || (t.short && norm(t.short) === w));
  if (hit) return { ok: true, value: hit };
  return { ok: false, reason: `税区分「${wanted}」はMFにありません。${near(master.taxes.map((t) => t.name), wanted)}` };
}

export function accountName(master: Master, id: string | undefined): string | undefined {
  return id ? master.accounts.find((a) => a.id === id)?.name : undefined;
}

export function taxName(master: Master, id: string | undefined): string | undefined {
  return id ? master.taxes.find((t) => t.id === id)?.name : undefined;
}
