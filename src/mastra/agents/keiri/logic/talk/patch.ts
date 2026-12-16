// 読み取った指示を、MF に実在する ID の差分にする。科目だけ変えたときの税区分は、その科目の既定。

import type { Change } from './interpret.js';
import { resolveAccount, resolveSub, resolveTax, type Master } from './master.js';

export type CounterPatch = {
  accountId?: string;
  accountName?: string;
  subAccountId?: string | null;
  subAccountName?: string;
  taxId?: string;
  taxName?: string;
  invoiceKind?: string;
  remark?: string;
};

/** 適格請求書でない仕入の控除割合は、取引日で変わる（経過措置）。 */
export function unqualifiedKind(date: string): string {
  if (date < '2026-10-01') return 'INVOICE_KIND_UNQUALIFIED_80';
  if (date < '2029-10-01') return 'INVOICE_KIND_UNQUALIFIED_50';
  return 'INVOICE_KIND_UNQUALIFIED';
}

export function invoiceKindOf(label: Change['invoice'], date: string): string | undefined {
  if (label === '適格') return 'INVOICE_KIND_QUALIFIED';
  if (label === '非適格') return unqualifiedKind(date);
  if (label === '対象外') return 'INVOICE_KIND_NOT_TARGET';
  return undefined;
}

export function invoiceLabel(kind: string | undefined): string {
  if (kind === 'INVOICE_KIND_QUALIFIED') return '適格';
  if (kind === 'INVOICE_KIND_NOT_TARGET' || !kind) return '';
  return '非適格';
}

export function buildPatch(
  master: Master,
  change: Change,
  date: string,
  currentAccountId?: string,
): { patch: CounterPatch; errors: string[] } {
  const errors: string[] = [];
  const patch: CounterPatch = {};
  let account = currentAccountId ? master.accounts.find((a) => a.id === currentAccountId) : undefined;
  if (change.account) {
    const found = resolveAccount(master, change.account);
    if (found.ok) {
      account = found.value;
      if (found.value.id !== currentAccountId) {
        patch.accountId = found.value.id;
        patch.accountName = found.value.name;
        patch.subAccountId = null;
        if (!change.tax && found.value.taxId) {
          patch.taxId = found.value.taxId;
          patch.taxName = master.taxes.find((t) => t.id === found.value.taxId)?.name;
        }
      }
    } else errors.push(found.reason);
  }
  if (change.sub_account) {
    if (!account) errors.push(`補助科目「${change.sub_account}」を付ける勘定科目が分かりません`);
    else {
      const found = resolveSub(account, change.sub_account);
      if (found.ok) {
        patch.subAccountId = found.value.id;
        patch.subAccountName = found.value.name;
      } else errors.push(found.reason);
    }
  }
  if (change.tax) {
    const found = resolveTax(master, change.tax);
    if (found.ok) {
      patch.taxId = found.value.id;
      patch.taxName = found.value.name;
    } else errors.push(found.reason);
  }
  const kind = invoiceKindOf(change.invoice, date);
  if (kind) patch.invoiceKind = kind;
  if (change.remark) patch.remark = change.remark;
  return { patch, errors };
}

export function isEmptyPatch(patch: CounterPatch): boolean {
  return Object.keys(patch).length === 0;
}

export function describePatch(patch: CounterPatch): string {
  const parts: string[] = [];
  if (patch.accountName) parts.push(`科目 ${patch.accountName}${patch.subAccountName ? `／${patch.subAccountName}` : ''}`);
  else if (patch.subAccountName) parts.push(`補助科目 ${patch.subAccountName}`);
  if (patch.taxName) parts.push(`税区分 ${patch.taxName}`);
  if (patch.invoiceKind) parts.push(`インボイス ${invoiceLabel(patch.invoiceKind) || '対象外'}`);
  if (patch.remark) parts.push(`摘要「${patch.remark}」`);
  return parts.join('・');
}
