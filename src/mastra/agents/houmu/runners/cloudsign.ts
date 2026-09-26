import { env } from '../../../shared/env.js';
import { goldExists, writeGold, type GoldRecord } from '../../../shared/gold/writer.js';
import { googleEnabled } from '../../../shared/google/auth.js';
import {
  createGmailClient,
  type FetchedMail,
  type GmailClient,
} from '../../../shared/google/gmail.js';
import { createDriveClient } from '../../../shared/google/drive.js';
import { loadPartnerRows } from '../../../shared/google/sheets.js';
import { MOCK_CLOUDSIGN_MAILS } from '../data/mailbox.mock.js';
import { MOCK_PARTNERS } from '../data/partners.mock.js';
import {
  processCloudsignMail,
  formatCloudsignSlack,
  type CloudsignProcessed,
} from '../logic/cloudsign-flow.js';
import { rowToRecord, type PartnerRecord } from '../tools/cloudsign/partner-match.js';
import { buildQuery } from '../tools/cloudsign/tool.js';
import { storeContract, type DriveClient } from '../tools/cloudsign/drive-store.js';
import { contractFromSigning } from '../../../shared/contracts/ledger.js';
import { upsertContract } from '../../../shared/contracts/store.js';
import type { ContractRecord } from '../../../shared/contracts/ledger.js';

export type CloudsignSource = 'gmail' | 'mock';

export type CloudsignRun = {
  items: CloudsignProcessed[];
  slack: { text: string; post: boolean }[];
  source: CloudsignSource;
  write: boolean;
  notes: string[];
};

export type CloudsignBatchOpts = {
  source?: CloudsignSource;
  write?: boolean;
  newerThanDays?: number;
  mails?: FetchedMail[];
  partners?: PartnerRecord[];
  gmail?: GmailClient;
  drive?: DriveClient;
  goldExists?: (id: string) => Promise<boolean>;
  writeGold?: (record: GoldRecord) => Promise<{ recorded: boolean }>;
  upsertContract?: (record: ContractRecord) => Promise<{ saved: boolean }>;
};

export function resolveCloudsignSource(raw = env('CLOUDSIGN_SOURCE')): CloudsignSource {
  return raw?.trim() === 'gmail' ? 'gmail' : 'mock';
}

export function resolveDriveWrite(raw = env('CLOUDSIGN_DRIVE_WRITE')): boolean {
  return raw?.trim() === '1';
}

export function resolveNewerThanDays(raw = env('CLOUDSIGN_NEWER_THAN_DAYS')): number {
  const n = Number(raw ?? '3');
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 3;
}

function toFetched(mails: FetchedMail[] | typeof MOCK_CLOUDSIGN_MAILS): FetchedMail[] {
  return mails.map((m, i) => ({
    id: 'id' in m && typeof m.id === 'string' ? m.id : `mock-${i}`,
    sender: m.sender,
    subject: m.subject,
    plaintextBody: m.plaintextBody,
    date: m.date,
    attachments: m.attachments,
    pdfContent: 'pdfContent' in m ? m.pdfContent : undefined,
  }));
}

async function fetchMails(
  source: CloudsignSource,
  newerThanDays: number,
  opts: CloudsignBatchOpts,
): Promise<FetchedMail[]> {
  if (opts.mails) return toFetched(opts.mails);
  if (source === 'mock') return toFetched(MOCK_CLOUDSIGN_MAILS);
  if (!googleEnabled()) {
    throw new Error(
      'CLOUDSIGN_SOURCE=gmail ですが GOOGLE_APPLICATION_CREDENTIALS と GOOGLE_IMPERSONATE が未設定です',
    );
  }
  const gmail = opts.gmail ?? createGmailClient();
  const ids = await gmail.search(buildQuery({ newerThanDays }));
  const out: FetchedMail[] = [];
  for (const id of ids) out.push(await gmail.getMessage(id));
  return out;
}

async function loadPartners(opts: CloudsignBatchOpts): Promise<PartnerRecord[]> {
  if (opts.partners) return opts.partners;
  const sheetId = env('GOOGLE_PARTNERS_SHEET_ID');
  if (sheetId && googleEnabled()) {
    const rows = await loadPartnerRows(sheetId, env('GOOGLE_PARTNERS_SHEET_RANGE'));
    return rows.map(rowToRecord);
  }
  return MOCK_PARTNERS;
}

function goldRecord(item: CloudsignProcessed): GoldRecord {
  return {
    id: item.docKey ?? '',
    title: `締結後: ${item.completion?.docTitle ?? item.docKey}`,
    domain: '法務',
    judgmentKind: '型4(機械)',
    detection: item.slackCase === '周知' ? '検知' : '要確認',
    triage: item.slackCase === '周知' ? '自動OK' : '人レビュー',
    severity: item.slackCase === '周知' ? '記録' : '確認',
    status: item.slackCase === '周知' ? null : '承認待ち',
    rationale:
      `slack=${item.slackCase} / match=${item.match?.status} / storeHold=${item.storage?.hold}` +
      ` / origin=${item.stored?.originDrive?.fileId ?? ''} / business=${item.stored?.businessDrive?.fileId ?? ''}`,
    memo: item.completion?.primaryCounterparty?.email ?? '',
    decidedAt: item.completion?.signedAt,
  };
}

export async function runCloudsignBatch(
  opts: CloudsignBatchOpts = {},
): Promise<CloudsignRun> {
  const source = opts.source ?? resolveCloudsignSource();
  const write = opts.write ?? resolveDriveWrite();
  const newerThanDays = opts.newerThanDays ?? resolveNewerThanDays();
  const existsFn = opts.goldExists ?? goldExists;
  const writeFn = opts.writeGold ?? writeGold;
  const notes: string[] = [];

  if (!write) {
    notes.push('ドライラン（CLOUDSIGN_DRIVE_WRITE 未設定）。Gold / Slack / Drive はしません。');
  }

  const [mails, partners] = await Promise.all([
    fetchMails(source, newerThanDays, opts),
    loadPartners(opts),
  ]);

  const items: CloudsignProcessed[] = [];
  const persisted: CloudsignProcessed[] = [];

  for (const mail of mails) {
    const item = processCloudsignMail(mail, partners);
    if (item.skipped || !item.docKey) {
      items.push(item);
      continue;
    }

    if (!write) {
      item.persistSkipped = 'dry_run';
      items.push(item);
      continue;
    }

    if (await existsFn(item.docKey)) {
      item.persistSkipped = 'already_recorded';
      items.push(item);
      continue;
    }

    if (item.storage?.hold || !item.completion?.hasPdf) {
      const { recorded } = await writeFn(goldRecord(item));
      if (recorded) persisted.push(item);
      items.push(item);
      continue;
    }

    const pdf = mail.pdfContent;
    if (!pdf) {
      item.persistSkipped = 'no_pdf_bytes';
      items.push(item);
      notes.push(`PDFバイトなし（Gold未記録・再実行可）: ${item.docKey}`);
      continue;
    }

    try {
      const drive = opts.drive ?? createDriveClient();
      item.stored = await storeContract(drive, {
        docTitle: item.completion.docTitle,
        hasPdf: true,
        pdfContent: pdf,
        classify: item.classify!,
        match: item.match!,
      });
    } catch (e) {
      item.persistSkipped = 'store_failed';
      item.persistError = (e as Error).message;
      items.push(item);
      notes.push(`Drive失敗（Gold未記録）: ${item.docKey}: ${(e as Error).message}`);
      continue;
    }

    try {
      const save = opts.upsertContract ?? upsertContract;
      await save(contractFromSigning({
        key: item.docKey,
        title: item.completion.docTitle,
        clientName:
          item.match?.clientName
          ?? item.completion.primaryCounterparty?.company
          ?? item.completion.primaryCounterparty?.name
          ?? '',
        contractType: item.classify?.contractType,
        signedOn: item.completion.signedAt,
        originUrl: item.stored?.originDrive?.url ?? '',
        businessUrl: item.stored?.businessDrive?.url,
        pNo: item.match?.pNo,
        domain: item.completion.primaryCounterparty?.domain,
        needsReview: item.slackCase !== '周知',
        hasPdf: true,
      }));
    } catch (e) {
      notes.push(`契約一覧の更新に失敗: ${item.docKey}: ${(e as Error).message}`);
    }

    const { recorded } = await writeFn(goldRecord(item));
    if (recorded) persisted.push(item);
    items.push(item);
  }

  const slack =
    persisted.length > 0
      ? [{ text: formatCloudsignSlack(persisted, 'stored'), post: true }]
      : [];

  return { items, slack, source, write, notes };
}
