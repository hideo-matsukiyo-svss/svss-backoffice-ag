// 顧客MTGか社内MTGかの振り分け。保存先は Meeting Notes（クライアント）か ミーティング（社内BO）。
// 根拠は2つ: ①会議名（カレンダーの件名）にクライアント名・別名が入っているか
//            ②参加者に社外ドメインがあり、それがクライアントのドメインに紐づくか
// どちらにも当たらず社外参加者もいなければ社内。迷うものは保存せず保留にする。

export type ClientRecord = {
  pageId: string;
  name: string;
  aliases: string[];
  domains: string[];
};

export type Attendee = { name?: string; email?: string };

export type Classification =
  | { kind: 'client'; clients: ClientRecord[]; basis: string[]; unmatchedDomains: string[] }
  | { kind: 'internal'; basis: string[] }
  | { kind: 'hold'; reason: string; basis: string[]; externalDomains: string[] };

export const SELF_DOMAINS = ['svss.ltd'];
// 個人メールは会社と結びつかないので、ドメイン照合には使わない
export const GENERIC_DOMAINS = [
  'gmail.com', 'googlemail.com', 'yahoo.co.jp', 'yahoo.com', 'outlook.com', 'outlook.jp',
  'hotmail.com', 'hotmail.co.jp', 'icloud.com', 'me.com', 'live.jp', 'docomo.ne.jp',
  'ezweb.ne.jp', 'softbank.ne.jp', 'i.softbank.jp',
];
// 自社の行は会議名照合から外す（「SVSS定例」を顧客扱いしない）
const SELF_CLIENT_NAMES = ['svss'];

export function normalizeName(s: string): string {
  return (s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/株式会社|\(株\)|㈱|合同会社|有限会社|様|さま/g, '')
    .replace(/[\s・._\-－―/／|｜]+/g, '');
}

export function domainOf(email?: string): string {
  const at = (email ?? '').lastIndexOf('@');
  return at < 0 ? '' : email!.slice(at + 1).trim().toLowerCase();
}

function domainMatches(domain: string, clientDomain: string): boolean {
  const d = clientDomain.trim().toLowerCase().replace(/^@/, '');
  return !!d && (domain === d || domain.endsWith(`.${d}`));
}

/** 会議名に入っているクライアント。短い名前が長い名前の一部として当たったものは捨てる */
export function clientsByTitle(title: string, clients: ClientRecord[]): ClientRecord[] {
  const t = normalizeName(title);
  const hits: { client: ClientRecord; key: string }[] = [];
  for (const c of clients) {
    const keys = [c.name, ...c.aliases].map(normalizeName).filter((k) => k.length >= 2);
    if (keys.some((k) => SELF_CLIENT_NAMES.includes(k))) continue;
    const key = keys.filter((k) => t.includes(k)).sort((a, b) => b.length - a.length)[0];
    if (key) hits.push({ client: c, key });
  }
  return hits
    .filter((h) => !hits.some((o) => o.client !== h.client && o.key.length > h.key.length && o.key.includes(h.key)))
    .map((h) => h.client);
}

export function classifyMeeting(
  meeting: { name: string; attendees?: Attendee[] },
  clients: ClientRecord[],
): Classification {
  const byTitle = clientsByTitle(meeting.name, clients);

  const external = [...new Set(
    (meeting.attendees ?? [])
      .map((a) => domainOf(a.email))
      .filter((d) => d && !SELF_DOMAINS.some((s) => domainMatches(d, s))),
  )];
  const companyDomains = external.filter((d) => !GENERIC_DOMAINS.includes(d));
  const byDomain = clients.filter((c) => companyDomains.some((d) => c.domains.some((cd) => domainMatches(d, cd))));
  const unmatchedDomains = companyDomains.filter(
    (d) => !clients.some((c) => c.domains.some((cd) => domainMatches(d, cd))),
  );

  const basis = [
    ...byTitle.map((c) => `会議名: ${c.name}`),
    ...byDomain.map((c) => `ドメイン: ${c.name}`),
  ];

  if (byTitle.length > 0 && byDomain.length > 0 && !byTitle.some((c) => byDomain.includes(c))) {
    return { kind: 'hold', reason: '会議名と参加者ドメインで別のクライアントを指している', basis, externalDomains: external };
  }
  const matched = [...new Set([...byTitle, ...byDomain])];
  if (matched.length > 1) {
    return { kind: 'hold', reason: '複数のクライアントに当たった', basis, externalDomains: external };
  }
  if (matched.length === 1) {
    return { kind: 'client', clients: matched, basis, unmatchedDomains };
  }
  if (external.length > 0) {
    return { kind: 'hold', reason: '社外の参加者がいるが、どのクライアントにも紐づかない', basis, externalDomains: external };
  }
  return { kind: 'internal', basis: ['会議名にクライアント名なし・社外参加者なし'] };
}
