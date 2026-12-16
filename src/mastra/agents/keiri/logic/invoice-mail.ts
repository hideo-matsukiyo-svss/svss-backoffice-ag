// invoice@ の受信メールを読むための小道具（差出人・受信日・対象月・PDF有無・検索条件）。AIは使わない。

import type { FetchedMail } from '../../../shared/google/gmail.js';

const MONTH_PATTERNS = [
  /(20\d{2})\s*年\s*(\d{1,2})\s*月/g,
  /(20\d{2})[-/.](\d{1,2})(?!\d)/g,
];

export function parseFromHeader(from: string): { email: string; name?: string } {
  const angled = from.match(/<([^>]+)>/);
  const email = (angled?.[1] ?? from).trim().toLowerCase();
  if (!angled || angled.index == null) return { email };
  const raw = from.slice(0, angled.index).trim().replace(/^"|"$/g, '').trim();
  return raw ? { email, name: raw } : { email };
}

export function receivedDateInTokyo(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function targetMonthsIn(text: string): string[] {
  const found = new Set<string>();
  for (const pattern of MONTH_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      const month = Number(match[2]);
      if (month >= 1 && month <= 12) {
        found.add(`${match[1]}-${String(month).padStart(2, '0')}`);
      }
    }
  }
  return [...found];
}

export function mailHasPdf(mail: FetchedMail): boolean {
  if (mail.pdfContent && mail.pdfContent.length > 0) return true;
  return (mail.attachments ?? []).some((attachment) => {
    const mime = attachment.mimeType.toLowerCase();
    return mime === 'application/pdf' || /\.pdf$/i.test(attachment.filename);
  });
}

export const INVOICE_GROUP = 'invoice@svss.ltd';

/** グループ宛だけを、そのメールが届くユーザーの受信箱から取る。 */
export function invoiceMailQuery(newerThanDays: number, group = INVOICE_GROUP): string {
  const address = group.trim().toLowerCase();
  if (!/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(address)) {
    throw new Error('請求書グループのアドレスが不正です');
  }
  return `newer_than:${newerThanDays}d (to:${address} OR deliveredto:${address})`;
}
