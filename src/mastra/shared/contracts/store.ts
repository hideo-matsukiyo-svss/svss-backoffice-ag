// 契約書情報一覧（Notion）。DB が未設定のときだけ請求送付のサンプルを使う。
// 書き込む項目は、いま一覧にあるものだけ。無い列は作らない。

import { MOCK_CONTRACTS } from '../../agents/keiri/data/contracts.mock.js';
import type { BillingContract } from '../../agents/keiri/logic/invoice-send.js';
import { env } from '../env.js';
import { notion, notionEnabled } from '../notion/client.js';
import {
  billingContractsOf,
  mergeContract,
  type ContractRecord,
  type RegistrationStatus,
} from './ledger.js';

export function contractsDbId(): string {
  return env('NOTION_CONTRACTS_DB') ?? '';
}

function text(value: string) {
  return { rich_text: value ? [{ text: { content: value } }] : [] };
}

function plain(rich: { plain_text?: string }[] | undefined): string {
  return (rich ?? []).map((item) => item.plain_text ?? '').join('');
}

function dateOf(value: { start?: string | null } | null | undefined): string {
  return value?.start?.slice(0, 10) ?? '';
}

function filledText(properties: Record<string, unknown>, name: string, value: string) {
  if (value.trim()) properties[name] = text(value);
}

/** 空欄は送らない。人が書いた契約条件を消さない。契約番号は自動採番なので触らない。 */
function propertiesOf(record: ContractRecord): Record<string, unknown> {
  const properties: Record<string, unknown> = {
    登録ステータス: { select: { name: record.status } },
  };
  if (record.title || record.clientName) {
    properties['契約名'] = { title: [{ text: { content: record.title || record.clientName } }] };
  }
  filledText(properties, '契約当事者（相手方）', record.clientName);
  filledText(properties, '契約当事者（自社）', record.selfParty);
  filledText(properties, '契約種別', record.contractType);
  filledText(properties, '契約金額', record.amountText);
  filledText(properties, '支払い条件', record.paymentTerms);
  filledText(properties, '契約更新の有無', record.renewal);
  filledText(properties, '更新期限', record.renewalDeadline);
  filledText(properties, '契約解除条件', record.termination);
  filledText(properties, '違約金・ペナルティ', record.penalty);
  filledText(properties, '損害賠償条項', record.damages);
  filledText(properties, '主な契約内容', record.summary);
  filledText(properties, '取引先P番号', record.pNo);
  filledText(properties, '相手方ドメイン', record.domain);
  if (record.originUrl) properties['原本Drive'] = { url: record.originUrl };
  if (record.businessUrl) properties['事業側Drive'] = { url: record.businessUrl };
  if (record.signedOn) properties['締結日'] = { date: { start: record.signedOn } };
  if (record.issuedOn) properties['発行日'] = { date: { start: record.issuedOn } };
  if (record.endOn) properties['契約終了日'] = { date: { start: record.endOn } };
  return properties;
}

function statusOf(name: string | undefined): RegistrationStatus {
  if (name === '自動登録済' || name === '要確認' || name === '保留(PDF添付なし)') return name;
  return '要確認';
}

function recordOf(page: { id: string; properties: Record<string, any> }): ContractRecord {
  const props = page.properties;
  return {
    key: page.id,
    title: plain(props['契約名']?.title),
    clientName: plain(props['契約当事者（相手方）']?.rich_text),
    selfParty: plain(props['契約当事者（自社）']?.rich_text),
    contractType: plain(props['契約種別']?.rich_text),
    signedOn: dateOf(props['締結日']?.date),
    issuedOn: dateOf(props['発行日']?.date),
    endOn: dateOf(props['契約終了日']?.date),
    amountText: plain(props['契約金額']?.rich_text),
    paymentTerms: plain(props['支払い条件']?.rich_text),
    renewal: plain(props['契約更新の有無']?.rich_text),
    renewalDeadline: plain(props['更新期限']?.rich_text),
    termination: plain(props['契約解除条件']?.rich_text),
    penalty: plain(props['違約金・ペナルティ']?.rich_text),
    damages: plain(props['損害賠償条項']?.rich_text),
    summary: plain(props['主な契約内容']?.rich_text),
    originUrl: props['原本Drive']?.url ?? '',
    businessUrl: props['事業側Drive']?.url ?? '',
    pNo: plain(props['取引先P番号']?.rich_text),
    domain: plain(props['相手方ドメイン']?.rich_text),
    status: statusOf(props['登録ステータス']?.select?.name),
    directorName: '',
    directorEmail: '',
    billingModel: '',
    unitPrice: 0,
    unitLabel: '',
  };
}

function sampleRecords(): ContractRecord[] {
  return MOCK_CONTRACTS.map((contract) => ({
    key: contract.id,
    title: contract.clientName,
    clientName: contract.clientName,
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
    status: '自動登録済' as const,
    directorName: contract.directorName,
    directorEmail: contract.directorEmail,
    billingModel: contract.billingModel,
    unitPrice: contract.unitPrice,
    unitLabel: contract.unitLabel,
  }));
}

export async function fetchContractRecords(): Promise<ContractRecord[]> {
  const databaseId = contractsDbId();
  if (!notionEnabled() || !databaseId) return sampleRecords();

  const records: ContractRecord[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion().databases.query({
      database_id: databaseId,
      start_cursor: cursor,
      page_size: 100,
    });
    for (const page of res.results) {
      if (!('properties' in page)) continue;
      records.push(recordOf(page as { id: string; properties: Record<string, any> }));
    }
    cursor = res.has_more ? res.next_cursor ?? undefined : undefined;
  } while (cursor);
  return records;
}

export async function fetchBillingContracts(): Promise<BillingContract[]> {
  return billingContractsOf(await fetchContractRecords());
}

async function findPageId(databaseId: string, record: ContractRecord): Promise<string | undefined> {
  if (record.originUrl) {
    const byUrl = await notion().databases.query({
      database_id: databaseId,
      filter: { property: '原本Drive', url: { equals: record.originUrl } },
      page_size: 1,
    });
    if (byUrl.results[0]?.id) return byUrl.results[0].id;
  }
  if (!record.title || !record.clientName) return undefined;
  const byTitle = await notion().databases.query({
    database_id: databaseId,
    filter: {
      and: [
        { property: '契約名', title: { equals: record.title } },
        { property: '契約当事者（相手方）', rich_text: { equals: record.clientName } },
      ],
    },
    page_size: 1,
  });
  return byTitle.results[0]?.id;
}

/** 原本URL、無ければ契約名で追加または更新する。DB 未設定のときは何もしない。 */
export async function upsertContract(incoming: ContractRecord): Promise<{ saved: boolean }> {
  const databaseId = contractsDbId();
  if (!notionEnabled() || !databaseId) return { saved: false };

  const pageId = await findPageId(databaseId, incoming);
  if (!pageId) {
    await notion().pages.create({
      parent: { database_id: databaseId },
      properties: propertiesOf(incoming) as any,
    });
    return { saved: true };
  }
  const page = await notion().pages.retrieve({ page_id: pageId });
  const existing = 'properties' in page
    ? recordOf(page as { id: string; properties: Record<string, any> })
    : undefined;
  const merged = mergeContract(existing, { ...incoming, key: pageId });
  await notion().pages.update({ page_id: pageId, properties: propertiesOf(merged) as any });
  return { saved: true };
}
