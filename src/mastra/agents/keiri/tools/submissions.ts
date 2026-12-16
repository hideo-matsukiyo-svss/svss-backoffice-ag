// invoice@ の受信メール（原本層）。INVOICE_SOURCE=gmail のときだけ読む。
// 未設定のときは空を返す。モックを本番判定に混ぜない。

import fs from 'node:fs';
import { env } from '../../../shared/env.js';
import { googleKeyFile } from '../../../shared/google/auth.js';
import { createGmailClient, type FetchedMail, type GmailClient } from '../../../shared/google/gmail.js';
import { INVOICE_GROUP, invoiceMailQuery } from '../logic/invoice-mail.js';

export type InvoiceSource = 'mock' | 'gmail';

export type FetchSubmissionsOpts = {
  source?: InvoiceSource;
  gmail?: GmailClient;
  mails?: FetchedMail[];
  newerThanDays?: number;
};

export function resolveInvoiceSource(raw = env('INVOICE_SOURCE')): InvoiceSource {
  return raw?.trim() === 'gmail' ? 'gmail' : 'mock';
}

export function resolveInvoiceNewerThanDays(raw = env('INVOICE_NEWER_THAN_DAYS')): number {
  const n = Number(raw ?? '45');
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 45;
}

export function invoiceImpersonate(): string | undefined {
  return env('INVOICE_GMAIL_IMPERSONATE');
}

/** なりすまし先は受信するユーザー。ここはグループアドレス。 */
export function invoiceGroup(raw = env('INVOICE_GROUP')): string {
  return raw?.trim() || INVOICE_GROUP;
}

/** 仕訳取込が読む受信そのもの。gmail 以外は空。 */
export async function fetchInvoiceMails(opts: FetchSubmissionsOpts = {}): Promise<FetchedMail[]> {
  if (opts.mails) return opts.mails;
  const source = opts.source ?? resolveInvoiceSource();
  if (source !== 'gmail') return [];
  const keyFile = googleKeyFile();
  const subject = invoiceImpersonate();
  if (!keyFile || !subject || !fs.existsSync(keyFile)) {
    throw new Error(
      'INVOICE_SOURCE=gmail ですが GOOGLE_APPLICATION_CREDENTIALS と INVOICE_GMAIL_IMPERSONATE が未設定です',
    );
  }
  const days = opts.newerThanDays ?? resolveInvoiceNewerThanDays();
  const gmail = opts.gmail ?? createGmailClient(subject);
  const ids = await gmail.search(invoiceMailQuery(days, invoiceGroup()));
  const mails: FetchedMail[] = [];
  for (const id of ids) mails.push(await gmail.getMessage(id));
  return mails;
}
