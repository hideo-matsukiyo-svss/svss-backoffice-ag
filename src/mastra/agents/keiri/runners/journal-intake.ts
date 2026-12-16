// 受領請求書と立替の差分を Slack へ出す。本登録は「登録してよい」のあと、接続があるときだけ。

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { env } from '../../../shared/env.js';
import { postMessage, listThreadReplies } from '../../../shared/slack/client.js';
import { REVIEW_NOTIFY } from '../config/notify.js';
import { createDriveReader, scanDriveExpenses } from '../logic/expenses/drive-expenses.js';
import { driveChanges, type DriveSnap } from '../logic/intake/drive-diff.js';
import type { AccountMaster } from '../logic/intake/estimate-accounts.js';
import { planIntake, type IntakeMail } from '../logic/intake/plan.js';
import {
  applyReply,
  commitApproved,
  latestReply,
  mergeNotice,
  planRegistration,
  type JournalPoster,
  type LedgerItem,
} from '../logic/intake/confirm.js';
import { fetchInvoiceMails, invoiceImpersonate } from '../tools/submissions.js';
import { createGmailClient } from '../../../shared/google/gmail.js';
import { createAccountingClient, exchangeApiKey } from '../logic/intake/mf-client.js';
import { createMfPoster } from '../logic/intake/mf-poster.js';

export const INTAKE_LEDGER = resolve('.data/journal-intake.json');
const LEDGER = INTAKE_LEDGER;
const DRIVE_SNAPSHOT = resolve('.data/journal-drive-snapshot.json');

export type JournalIntakeRun = {
  enabled: boolean;
  notes: string[];
  posted: number;
  ledger: LedgerItem[];
};

type Deps = {
  loadMails: () => Promise<IntakeMail[]>;
  loadDrive: () => Promise<{ hasBaseline: boolean; previous: DriveSnap[]; current: DriveSnap[] } | null>;
  saveDriveBaseline: (files: DriveSnap[]) => Promise<void>;
  readLedger: () => Promise<LedgerItem[]>;
  writeLedger: (items: LedgerItem[]) => Promise<void>;
  post: (text: string) => Promise<{ ok: boolean; ts?: string }>;
  replies: (threadTs: string) => Promise<{ ts: string; text: string; botId?: string }[]>;
  loadMaster?: () => Promise<AccountMaster | undefined>;
  poster?: JournalPoster;
};

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export async function connectPoster(ledger: LedgerItem[]): Promise<JournalPoster | undefined> {
  const apiKey = env('MF_API_KEY');
  const officeCode = env('MF_OFFICE_CODE');
  if (!apiKey || !officeCode) return undefined;
  const token = await exchangeApiKey(apiKey);
  const client = createAccountingClient({ officeCode, accessToken: token.accessToken });
  return createMfPoster({
    client,
    draftOf: (key) => ledger.find((item) => item.key === key)?.mf,
    async loadVoucher(item) {
      const prefix = 'vendor_invoice_email|';
      const subject = invoiceImpersonate();
      if (!item.key.startsWith(prefix) || !subject) return null;
      const mail = await createGmailClient(subject).getMessage(item.key.slice(prefix.length));
      if (!mail.pdfContent?.byteLength) return null;
      const named = mail.attachments?.find((file) => file.filename.toLowerCase().endsWith('.pdf'))?.filename;
      return { fileName: named || 'invoice.pdf', bytes: mail.pdfContent };
    },
  });
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

function defaultDeps(): Deps {
  return {
    loadMails: () => fetchInvoiceMails(),
    async loadDrive() {
      const token = env('GOOGLE_DRIVE_ACCESS_TOKEN');
      const configPath = resolve(env('JOURNAL_DRIVE_CONFIG') ?? '.data/drive.json');
      if (!token) return null;
      let config: unknown;
      try {
        config = JSON.parse(await readFile(configPath, 'utf8'));
      } catch {
        return null;
      }
      const scan = await scanDriveExpenses(createDriveReader(token), config);
      const current = scan.batch.records.map((record) => ({
        fileId: record.fileId,
        fileName: record.fileName ?? record.fileId,
        sha256: record.evidence[0]?.sha256,
      }));
      const stored = await readJson<{ files?: DriveSnap[] }>(DRIVE_SNAPSHOT, {});
      return { hasBaseline: Array.isArray(stored.files), previous: stored.files ?? [], current };
    },
    saveDriveBaseline: (files) => writeJson(DRIVE_SNAPSHOT, { files }),
    readLedger: () => readJson<LedgerItem[]>(LEDGER, []),
    writeLedger: (items) => writeJson(LEDGER, items),
    async post(text) {
      const result = await postMessage({ channel: REVIEW_NOTIFY.slackChannelId, text });
      return { ok: result.ok, ts: result.ts };
    },
    async replies(threadTs) {
      const rows = await listThreadReplies({ channel: REVIEW_NOTIFY.slackChannelId, threadTs });
      return rows.map((row) => ({ ts: row.ts, text: row.text, botId: row.botId }));
    },
    async loadMaster() {
      const apiKey = env('MF_API_KEY');
      const officeCode = env('MF_OFFICE_CODE');
      if (!apiKey || !officeCode) return undefined;
      const token = await exchangeApiKey(apiKey);
      return createAccountingClient({ officeCode, accessToken: token.accessToken }).master();
    },
  };
}

export async function runJournalIntake(deps: Deps = defaultDeps()): Promise<JournalIntakeRun> {
  const notes: string[] = [];
  let mails: IntakeMail[] = [];
  try {
    mails = await deps.loadMails();
  } catch (error) {
    notes.push(error instanceof Error ? error.message : '受領請求書を読めません');
  }
  if (mails.length === 0 && env('INVOICE_SOURCE') !== 'gmail' && notes.length === 0) {
    notes.push('受領請求書は INVOICE_SOURCE=gmail のとき、届いたメールを読みます');
  }

  let changes: ReturnType<typeof driveChanges>['changes'] = [];
  try {
    const drive = await deps.loadDrive();
    if (!drive) {
      notes.push('立替は GOOGLE_DRIVE_ACCESS_TOKEN と .data/drive.json があるとき、1日1回フォルダを見ます');
    } else {
      const result = driveChanges(drive);
      changes = result.changes;
      if (result.savedBaseline) {
        await deps.saveDriveBaseline(drive.current);
        notes.push('立替フォルダのいまの一覧を基準にしました。この回は候補を作りません');
      }
    }
  } catch (error) {
    notes.push(error instanceof Error ? error.message : '立替フォルダを読めません');
  }

  let master: AccountMaster | undefined;
  try {
    master = await deps.loadMaster?.();
  } catch (error) {
    notes.push(error instanceof Error ? error.message : 'MFの科目一覧を読めません');
  }
  const notices = await planIntake({ mails, driveChanges: changes, master });
  let ledger = await deps.readLedger();
  let posted = 0;
  for (const notice of notices) {
    const before = ledger;
    const merged = mergeNotice(ledger, notice);
    if (!merged.post) continue;
    const result = await deps.post(notice.text);
    if (!result.ok) {
      notes.push('Slackへの確認依頼が失敗したため、台帳は更新していません');
      ledger = before;
      continue;
    }
    posted += 1;
    if (!result.ts) notes.push('Slackがモックのため、返信をこの確認に結びつけられません');
    ledger = merged.items;
    const index = ledger.findIndex((item) => item.key === notice.key);
    if (index >= 0) ledger[index] = { ...ledger[index], slackTs: result.ts };
  }

  let poster = deps.poster;
  // 常駐の会話プロセス（KEIRI_TALK=1）が返信を読むときは、ここでは読まない。古い返信で承認し直さないため。
  const handleReplies = env('KEIRI_TALK') !== '1';
  for (let index = 0; handleReplies && index < ledger.length; index++) {
    const item = ledger[index];
    if (!item.slackTs) continue;
    let replies: { ts: string; text: string; botId?: string }[] = [];
    try {
      replies = await deps.replies(item.slackTs);
    } catch (error) {
      notes.push(error instanceof Error ? error.message : 'Slackの返信を読めません');
      continue;
    }
    const next = applyReply(item, latestReply(replies, item.slackTs));
    const plan = planRegistration(next);
    if (plan.type === '仕訳を登録' && !next.mf) {
      notes.push(`${next.key}: 科目IDが無いので、MFには送っていません`);
      ledger[index] = next;
      continue;
    }
    if (!poster && (plan.type === '仕訳を登録' || plan.type === '証憑だけ付ける')) {
      try {
        poster = await connectPoster(ledger);
      } catch (error) {
        notes.push(error instanceof Error ? error.message : 'MFに接続できません');
        ledger[index] = next;
        continue;
      }
    }
    if (!poster) {
      if (plan.type === '仕訳を登録' || plan.type === '証憑だけ付ける') {
        notes.push(`${next.key}: 「登録してよい」を受けました。MFのAPIキーか事業者番号がありません`);
      }
      ledger[index] = next;
      continue;
    }
    ledger[index] = next;
    ledger[index] = await commitApproved(ledger[index], poster);
  }

  await deps.writeLedger(ledger);
  return { enabled: true, notes, posted, ledger };
}
