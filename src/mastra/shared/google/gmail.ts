import { google } from 'googleapis';
import { GMAIL_SCOPES, googleAuth } from './auth.js';

export type GmailAttachmentMeta = { filename: string; mimeType: string };

export type FetchedMail = {
  id: string;
  sender: string;
  subject: string;
  plaintextBody: string;
  date: string;
  attachments?: GmailAttachmentMeta[];
  htmlBody?: string;
  pdfContent?: Buffer;
};

export interface GmailClient {
  search(query: string): Promise<string[]>;
  getMessage(id: string): Promise<FetchedMail>;
}

export type GmailPart = {
  mimeType?: string | null;
  filename?: string | null;
  body?: { data?: string | null; attachmentId?: string | null } | null;
  headers?: { name?: string | null; value?: string | null }[] | null;
  parts?: GmailPart[] | null;
};

export type PdfRef = { attachmentId?: string; data?: string };

export function decodeBase64Url(data: string): Buffer {
  return Buffer.from(data, 'base64url');
}

function headerOf(part: GmailPart | null | undefined, name: string): string {
  const n = name.toLowerCase();
  for (const h of part?.headers ?? []) {
    if ((h.name ?? '').toLowerCase() === n) return h.value ?? '';
  }
  return '';
}

function isPdfPart(part: GmailPart): boolean {
  const mime = (part.mimeType ?? '').toLowerCase();
  const name = part.filename ?? '';
  return mime === 'application/pdf' || /\.pdf$/i.test(name);
}

function walk(
  part: GmailPart | null | undefined,
  acc: { texts: string[]; htmls: string[]; attachments: GmailAttachmentMeta[]; pdfs: PdfRef[] },
): void {
  if (!part) return;
  if (part.parts?.length) {
    for (const child of part.parts) walk(child, acc);
    return;
  }
  const mime = (part.mimeType ?? '').toLowerCase();
  if (mime === 'text/plain' && part.body?.data) {
    acc.texts.push(decodeBase64Url(part.body.data).toString('utf8'));
  }
  if (mime === 'text/html' && part.body?.data) {
    acc.htmls.push(decodeBase64Url(part.body.data).toString('utf8'));
  }
  const filename = (part.filename ?? '').trim();
  if (filename) {
    acc.attachments.push({ filename, mimeType: part.mimeType ?? '' });
  }
  if (isPdfPart(part)) {
    acc.pdfs.push({
      attachmentId: part.body?.attachmentId ?? undefined,
      data: part.body?.data ?? undefined,
    });
  }
}

function toIsoDate(dateHeader: string, internalDate?: string | null): string {
  if (dateHeader) {
    const d = new Date(dateHeader);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (internalDate) {
    const n = Number(internalDate);
    if (Number.isFinite(n)) return new Date(n).toISOString();
  }
  return new Date().toISOString();
}

/** Gmail API の payload を RawMail 相当へ（PDFバイト取得は呼び出し側）。 */
export function parseGmailMessage(args: {
  id: string;
  internalDate?: string | null;
  payload?: GmailPart | null;
}): { mail: Omit<FetchedMail, 'pdfContent'>; pdfRef?: PdfRef } {
  const acc = {
    texts: [] as string[],
    htmls: [] as string[],
    attachments: [] as GmailAttachmentMeta[],
    pdfs: [] as PdfRef[],
  };
  walk(args.payload, acc);
  const mail: Omit<FetchedMail, 'pdfContent'> = {
    id: args.id,
    sender: headerOf(args.payload, 'From'),
    subject: headerOf(args.payload, 'Subject'),
    plaintextBody: acc.texts.join('\n'),
    htmlBody: acc.htmls.length ? acc.htmls.join('\n') : undefined,
    date: toIsoDate(headerOf(args.payload, 'Date'), args.internalDate),
    attachments: acc.attachments.length ? acc.attachments : undefined,
  };
  return { mail, pdfRef: acc.pdfs[0] };
}

export function createGmailClient(subject?: string): GmailClient {
  const auth = googleAuth(GMAIL_SCOPES, subject);
  const gmail = google.gmail({ version: 'v1', auth });

  return {
    async search(query: string): Promise<string[]> {
      const ids: string[] = [];
      let pageToken: string | undefined;
      do {
        const res = await gmail.users.messages.list({
          userId: 'me',
          q: query,
          maxResults: 100,
          pageToken,
        });
        for (const m of res.data.messages ?? []) {
          if (m.id) ids.push(m.id);
        }
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken);
      return ids;
    },

    async getMessage(id: string): Promise<FetchedMail> {
      const res = await gmail.users.messages.get({
        userId: 'me',
        id,
        format: 'full',
      });
      const parsed = parseGmailMessage({
        id,
        internalDate: res.data.internalDate,
        payload: res.data.payload,
      });
      let pdfContent: Buffer | undefined;
      if (parsed.pdfRef?.data) {
        pdfContent = decodeBase64Url(parsed.pdfRef.data);
      } else if (parsed.pdfRef?.attachmentId) {
        const att = await gmail.users.messages.attachments.get({
          userId: 'me',
          messageId: id,
          id: parsed.pdfRef.attachmentId,
        });
        if (att.data.data) pdfContent = decodeBase64Url(att.data.data);
      }
      return { ...parsed.mail, pdfContent };
    },
  };
}
