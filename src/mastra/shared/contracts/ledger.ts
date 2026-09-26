// Notion「契約書情報一覧」の1行。
// https://app.notion.com/p/svssltd/1ba4df15d67380619aa5d05e517a4fa9
// 課金区分・単価・担当ディレクターは、この一覧にはまだ無い。請求送付には使わない。

import type { BillingContract, BillingModel } from '../../agents/keiri/logic/invoice-send.js';

export type RegistrationStatus = '自動登録済' | '要確認' | '保留(PDF添付なし)';

export type ContractRecord = {
  key: string;
  title: string;
  clientName: string;
  selfParty: string;
  contractType: string;
  signedOn: string;
  issuedOn: string;
  endOn: string;
  amountText: string;
  paymentTerms: string;
  renewal: string;
  renewalDeadline: string;
  termination: string;
  penalty: string;
  damages: string;
  summary: string;
  originUrl: string;
  businessUrl: string;
  pNo: string;
  domain: string;
  status: RegistrationStatus;
  directorName: string;
  directorEmail: string;
  billingModel: BillingModel | '';
  unitPrice: number;
  unitLabel: string;
};

export type IntakeFile = { id: string; name: string; isFolder: boolean };

const EMPTY: Omit<ContractRecord, 'key' | 'title' | 'status'> = {
  clientName: '',
  selfParty: 'SVSS株式会社',
  contractType: '',
  signedOn: '',
  issuedOn: '',
  endOn: '',
  amountText: '',
  paymentTerms: '',
  renewal: '',
  renewalDeadline: '',
  termination: '',
  penalty: '',
  damages: '',
  summary: '',
  originUrl: '',
  businessUrl: '',
  pNo: '',
  domain: '',
  directorName: '',
  directorEmail: '',
  billingModel: '',
  unitPrice: 0,
  unitLabel: '',
};

function keep(existing: string, incoming: string): string {
  return incoming.trim() ? incoming : existing;
}

export function driveFileUrl(fileId: string): string {
  return fileId ? `https://drive.google.com/file/d/${fileId}/view` : '';
}

/** 一覧に課金区分が無いので、いまは請求対象にしない。 */
export function toBillingContract(record: ContractRecord): BillingContract | undefined {
  if (record.status !== '自動登録済') return undefined;
  if (record.billingModel !== '従量' && record.billingModel !== '定額') return undefined;
  if (!Number.isInteger(record.unitPrice) || record.unitPrice <= 0) return undefined;
  if (!record.clientName.trim()) return undefined;
  return {
    id: record.key,
    clientName: record.clientName,
    directorName: record.directorName,
    directorEmail: record.directorEmail,
    billingModel: record.billingModel,
    unitPrice: record.unitPrice,
    unitLabel: record.unitLabel,
  };
}

export function billingContractsOf(records: ContractRecord[]): BillingContract[] {
  return records.flatMap((record) => {
    const billing = toBillingContract(record);
    return billing ? [billing] : [];
  });
}

/** 空の上書きで、人が書いた契約条件を消さない。 */
export function mergeContract(existing: ContractRecord | undefined, incoming: ContractRecord): ContractRecord {
  if (!existing) return incoming;
  return {
    ...existing,
    key: existing.key || incoming.key,
    title: keep(existing.title, incoming.title),
    clientName: keep(existing.clientName, incoming.clientName),
    selfParty: keep(existing.selfParty, incoming.selfParty),
    contractType: keep(existing.contractType, incoming.contractType),
    signedOn: keep(existing.signedOn, incoming.signedOn),
    issuedOn: keep(existing.issuedOn, incoming.issuedOn),
    endOn: keep(existing.endOn, incoming.endOn),
    amountText: keep(existing.amountText, incoming.amountText),
    paymentTerms: keep(existing.paymentTerms, incoming.paymentTerms),
    renewal: keep(existing.renewal, incoming.renewal),
    renewalDeadline: keep(existing.renewalDeadline, incoming.renewalDeadline),
    termination: keep(existing.termination, incoming.termination),
    penalty: keep(existing.penalty, incoming.penalty),
    damages: keep(existing.damages, incoming.damages),
    summary: keep(existing.summary, incoming.summary),
    originUrl: keep(existing.originUrl, incoming.originUrl),
    businessUrl: keep(existing.businessUrl, incoming.businessUrl),
    pNo: keep(existing.pNo, incoming.pNo),
    domain: keep(existing.domain, incoming.domain),
    status: existing.status === '自動登録済' ? existing.status : incoming.status,
    directorName: keep(existing.directorName, incoming.directorName),
    directorEmail: keep(existing.directorEmail, incoming.directorEmail),
    billingModel: existing.billingModel || incoming.billingModel,
    unitPrice: existing.unitPrice > 0 ? existing.unitPrice : incoming.unitPrice,
    unitLabel: keep(existing.unitLabel, incoming.unitLabel),
  };
}

export function contractFromSigning(args: {
  key: string;
  title: string;
  clientName: string;
  contractType?: string;
  signedOn: string;
  originUrl: string;
  businessUrl?: string;
  pNo?: string;
  domain?: string;
  needsReview: boolean;
  hasPdf: boolean;
}): ContractRecord {
  const status: RegistrationStatus = !args.hasPdf
    ? '保留(PDF添付なし)'
    : args.needsReview
      ? '要確認'
      : '自動登録済';
  return {
    ...EMPTY,
    key: args.key,
    title: args.title,
    clientName: args.clientName,
    contractType: args.contractType ?? '',
    signedOn: args.signedOn.slice(0, 10),
    originUrl: args.originUrl,
    businessUrl: args.businessUrl ?? '',
    pNo: args.pNo ?? '',
    domain: args.domain ?? '',
    status,
  };
}

export function contractFromIntakeFile(file: IntakeFile): ContractRecord | undefined {
  if (file.isFolder || !/\.pdf$/i.test(file.name)) return undefined;
  return {
    ...EMPTY,
    key: `drive:${file.id}`,
    title: file.name.replace(/\.pdf$/i, '').trim(),
    originUrl: driveFileUrl(file.id),
    status: '要確認',
  };
}

export function recordsFromIntake(files: IntakeFile[]): ContractRecord[] {
  return files.flatMap((file) => {
    const record = contractFromIntakeFile(file);
    return record ? [record] : [];
  });
}
