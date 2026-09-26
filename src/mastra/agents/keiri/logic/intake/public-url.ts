// 請求メール本文の URL。ログイン不要でも、社内アドレスや PDF 以外は取りに行かない。

const URL_RE = /https:\/\/[^\s<>"']+/gi;

export function urlsIn(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(URL_RE)) {
    const raw = match[0].replace(/[)\].,。、]+$/g, '');
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:' && !url.username && !url.password) found.add(url.toString());
    } catch {
      // 壊れた表記は請求書リンクにしない
    }
  }
  return [...found];
}

export function urlsFromMail(plain: string, html?: string): string[] {
  const hrefs = html ? [...html.matchAll(/href=["']([^"']+)["']/gi)].map((m) => m[1]) : [];
  return urlsIn([plain, html ?? '', ...hrefs].join('\n'));
}

/** 請求書らしい URL だけを残す。ロゴや配信停止は取らない。 */
export function invoiceUrls(urls: string[]): string[] {
  return urls.filter((value) => {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || isBlockedHost(url.hostname) || blockedPort(url)) return false;
    const path = `${url.pathname}${url.search}`;
    return /\.pdf($|\?)/i.test(path) || /(invoice|bill|receipt|download|seikyu|billing)/i.test(path);
  });
}

export function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }
  return isBlockedAddress(host);
}

export function isBlockedAddress(address: string): boolean {
  const host = address.toLowerCase();
  if (host === '0.0.0.0' || host === '::' || host === '::1') return true;
  if (!host.includes(':') && !/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) return false;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if ([a, b, Number(v4[3]), Number(v4[4])].some((n) => n > 255)) return true;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  return host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80');
}

function blockedPort(url: URL): boolean {
  return url.port !== '' && url.port !== '443';
}
