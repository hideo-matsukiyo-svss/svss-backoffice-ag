// メールと立替の差分を、Slack に出す通知へ変える。金額が無いファイルは質問にし、候補の数値は作らない。

import { createHash } from 'node:crypto';
import {
  confirmationText,
  contentFingerprint,
  linkOnlyText,
  questionText,
  type ConfirmContent,
  type IntakeNotice,
} from './confirm.js';
import type { DriveChange } from './drive-diff.js';
import { fetchInvoicePdf, type FetchPdfDeps, type FetchPdfResult } from './fetch-pdf.js';
import { readInvoiceFields, type InvoiceReading } from './invoice-fields.js';
import { planMailFile, type MailFileInput } from './mail-file.js';
import { pdfPlainText } from './pdf-text.js';

export type IntakeMail = MailFileInput & { pdfContent?: Uint8Array };

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function questionFingerprint(sha: string, fileLabel: string, reading?: InvoiceReading): string {
  if (!reading) return `q|${sha}|${fileLabel}`;
  const description = (reading.description ?? '').replaceAll('|', '');
  return [
    'q',
    sha,
    fileLabel,
    reading.date ?? '',
    reading.amount ?? '',
    description,
    reading.qualified,
    reading.qualifiedNumber ?? '',
  ].join('|');
}

function fileNotice(args: {
  key: string;
  channel: IntakeNotice['channel'];
  fileLabel: string;
  sha: string;
  reason: string;
  reading?: InvoiceReading;
  content?: ConfirmContent;
}): IntakeNotice {
  if (args.content && args.content.fileSha256 === args.sha) {
    return {
      key: args.key,
      channel: args.channel,
      status: '確認待ち',
      fingerprint: contentFingerprint(args.content),
      text: confirmationText({ channel: args.channel, fileLabel: args.fileLabel, content: args.content }),
    };
  }
  return {
    key: args.key,
    channel: args.channel,
    status: '質問中',
    fingerprint: questionFingerprint(args.sha, args.fileLabel, args.reading),
    text: questionText({
      channel: args.channel,
      fileLabel: args.fileLabel,
      reason: args.reason,
      reading: args.reading,
    }),
  };
}

async function readingOf(bytes: Uint8Array | undefined): Promise<InvoiceReading | undefined> {
  if (!bytes?.byteLength) return undefined;
  return readInvoiceFields(await pdfPlainText(bytes));
}

export async function planIntake(args: {
  mails: IntakeMail[];
  driveChanges: DriveChange[];
  ready?: Record<string, ConfirmContent | undefined>;
  fetchPdf?: (url: string) => Promise<FetchPdfResult>;
  fetchDeps?: FetchPdfDeps;
}): Promise<IntakeNotice[]> {
  const fetchPdf = args.fetchPdf ?? ((url: string) => fetchInvoicePdf(url, args.fetchDeps));
  const notices: IntakeNotice[] = [];
  for (const mail of args.mails) {
    const plan = planMailFile(mail);
    const key = `vendor_invoice_email|${mail.id}`;
    if (plan.kind === 'skip') continue;
    if (plan.kind === 'ask') {
      notices.push({
        key,
        channel: '受領請求書',
        status: '質問中',
        fingerprint: `ask|${mail.id}|${plan.reason}`,
        text: questionText({ channel: '受領請求書', fileLabel: mail.id, reason: plan.reason }),
      });
      continue;
    }
    if (plan.kind === 'fetch_url') {
      const fetched = await fetchPdf(plan.url);
      if (fetched.kind === 'link_only') {
        notices.push({
          key,
          channel: '受領請求書',
          status: 'リンクのみ',
          fingerprint: `link|${plan.url}`,
          text: linkOnlyText({ url: plan.url, reason: fetched.reason }),
        });
        continue;
      }
      notices.push(fileNotice({
        key,
        channel: '受領請求書',
        fileLabel: fetched.filename,
        sha: fetched.sha256,
        reason: '添付の代わりに、URLからPDFを取得しました。',
        reading: await readingOf(fetched.bytes),
        content: args.ready?.[key],
      }));
      continue;
    }
    const sha = mail.pdfContent ? sha256(mail.pdfContent) : `name:${plan.filename}`;
    notices.push(fileNotice({
      key,
      channel: '受領請求書',
      fileLabel: plan.filename,
      sha,
      reason: mail.pdfContent
        ? 'PDFから項目を読めませんでした。'
        : 'PDFの中身が無いため、日付と金額はまだ取れません。',
      reading: await readingOf(mail.pdfContent),
      content: args.ready?.[key],
    }));
  }
  for (const file of args.driveChanges) {
    const key = `expense_reimbursement|${file.fileId}`;
    const sha = file.sha256 ?? `name:${file.fileId}`;
    const verb = file.change === 'added' ? '新しく格納されました。' : '中身が更新されました。';
    notices.push(fileNotice({
      key,
      channel: '立替経費',
      fileLabel: file.fileName,
      sha,
      reason: `${verb}日付・金額・取引先・科目は証憑からまだ取れていません。`,
      content: args.ready?.[key],
    }));
  }
  return notices;
}
