// URL を開いて PDF のバイトが返るときだけファイルにする。HTML や社内アドレスは候補にしない。

import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isBlockedAddress, isBlockedHost } from './public-url.js';

const MAX_BYTES = 10_000_000;
const MAX_HOPS = 3;

export type FetchPdfResult =
  | { kind: 'pdf'; filename: string; bytes: Uint8Array; sha256: string }
  | { kind: 'link_only'; reason: string };

export type FetchPdfDeps = {
  fetch?: typeof fetch;
  lookup?: (hostname: string) => Promise<string[]>;
};

function isPdf(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
}

function filenameFrom(url: string, header: string | null): string {
  const quoted = header?.match(/filename="([^"]+)"/i)?.[1];
  const plain = header?.match(/filename=([^;]+)/i)?.[1];
  const fromHeader = (quoted ?? plain ?? '').trim();
  let base = fromHeader;
  if (!base) {
    try {
      base = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    } catch {
      base = '';
    }
  }
  const clean = base.replace(/[/\\]/g, '').replace(/^\.+/, '').slice(0, 120);
  return clean.toLowerCase().endsWith('.pdf') ? clean : 'invoice.pdf';
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const rows = await dnsLookup(hostname, { all: true, verbatim: true });
  return rows.map((row) => row.address);
}

/** リダイレクト先も毎回、公開の HTTPS かつ PDF かを見る。認証ヘッダは付けない。 */
export async function fetchInvoicePdf(rawUrl: string, deps: FetchPdfDeps = {}): Promise<FetchPdfResult> {
  const request = deps.fetch ?? fetch;
  const lookup = deps.lookup ?? defaultLookup;
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    let url: URL;
    try {
      url = new URL(current);
    } catch {
      return { kind: 'link_only', reason: 'URLを読めません' };
    }
    if (url.protocol !== 'https:' || url.username || url.password || isBlockedHost(url.hostname) || (url.port !== '' && url.port !== '443')) {
      return { kind: 'link_only', reason: '公開のHTTPSではありません' };
    }
    let addresses: string[];
    try {
      addresses = await lookup(url.hostname);
    } catch {
      return { kind: 'link_only', reason: '接続先を確認できません' };
    }
    if (addresses.length === 0 || addresses.some((address) => isBlockedAddress(address))) {
      return { kind: 'link_only', reason: '社内アドレスには接続しません' };
    }
    let response: Response;
    try {
      response = await request(url.toString(), {
        redirect: 'manual',
        headers: { Accept: 'application/pdf,*/*;q=0.1' },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return { kind: 'link_only', reason: '取得できません' };
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location || hop === MAX_HOPS) return { kind: 'link_only', reason: 'PDFまで到達できません' };
      current = new URL(location, url).toString();
      continue;
    }
    if (!response.ok) return { kind: 'link_only', reason: 'PDFが返ってきません' };
    const length = Number(response.headers.get('content-length') ?? '');
    if (Number.isFinite(length) && length > MAX_BYTES) return { kind: 'link_only', reason: 'ファイルが大きすぎます' };
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES || !isPdf(bytes)) {
      return { kind: 'link_only', reason: 'PDFが返ってきません' };
    }
    return {
      kind: 'pdf',
      filename: filenameFrom(url.toString(), response.headers.get('content-disposition')),
      bytes,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }
  return { kind: 'link_only', reason: 'PDFまで到達できません' };
}
