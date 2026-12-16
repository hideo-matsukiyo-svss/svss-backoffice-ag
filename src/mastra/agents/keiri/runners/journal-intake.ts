// 受領請求書・立替の確認スレッド（2026-11 まで取込で作ったもの）の台帳と、MF への登録口。
// 新しい取込はしない。返信は常駐（keiri-talk）が読み、「登録してよい」のあとここから MF に登録する。

import { resolve } from 'node:path';
import { env } from '../../../shared/env.js';
import type { JournalPoster, LedgerItem } from '../logic/intake/confirm.js';
import { createGmailClient } from '../../../shared/google/gmail.js';
import { createAccountingClient, exchangeApiKey } from '../logic/intake/mf-client.js';
import { createMfPoster } from '../logic/intake/mf-poster.js';

export const INTAKE_LEDGER = resolve('.data/journal-intake.json');

function invoiceImpersonate(): string | undefined {
  return env('INVOICE_GMAIL_IMPERSONATE');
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
