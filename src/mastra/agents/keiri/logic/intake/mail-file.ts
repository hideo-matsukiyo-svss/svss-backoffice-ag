// invoice@ の1通を、添付・取得するURL・質問・見送りに分ける。中身の取得はしない。

import { invoiceUrls, urlsFromMail } from './public-url.js';

export type MailFileInput = {
  id: string;
  plaintextBody: string;
  htmlBody?: string;
  attachments?: { filename: string; mimeType: string }[];
};

export type MailFilePlan =
  | { kind: 'attachment'; messageId: string; filename: string }
  | { kind: 'fetch_url'; messageId: string; url: string }
  | { kind: 'ask'; messageId: string; reason: string }
  | { kind: 'skip'; messageId: string; reason: string };

function isPdfAttachment(file: { filename: string; mimeType: string }): boolean {
  return file.mimeType.toLowerCase() === 'application/pdf' || /\.pdf$/i.test(file.filename);
}

export function planMailFile(mail: MailFileInput): MailFilePlan {
  const pdfs = (mail.attachments ?? []).filter(isPdfAttachment);
  if (pdfs.length > 1) {
    return { kind: 'ask', messageId: mail.id, reason: '添付のPDFが複数あります。どれを請求書にするか指定してください。' };
  }
  if (pdfs.length === 1) {
    return { kind: 'attachment', messageId: mail.id, filename: pdfs[0].filename };
  }
  const links = invoiceUrls(urlsFromMail(mail.plaintextBody, mail.htmlBody));
  if (links.length > 1) {
    return { kind: 'ask', messageId: mail.id, reason: '請求書のURLが複数あります。どれを取るか指定してください。' };
  }
  if (links.length === 1) return { kind: 'fetch_url', messageId: mail.id, url: links[0] };
  return { kind: 'skip', messageId: mail.id, reason: '添付がありません' };
}
