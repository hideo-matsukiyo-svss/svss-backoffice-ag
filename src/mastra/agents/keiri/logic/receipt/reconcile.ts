// 受領請求書の照合（手順書§2〜3）。AIは使わない。
// 原本（ハッシュ）・請求番号・計上月で同じ請求書を1件にまとめ、再送で候補を増やさない。
// 取得に失敗した経路があるときは「要確認」にして、未着と断定しない。

export type ExpectedInvoice = {
  vendorKey: string;
  vendorName: string;
  accrualMonth: string; // "YYYY-MM"
  /** 契約・提出合意で裏付けた提出期限（日本時間 "YYYY-MM-DD HH:mm"）。無ければ期限不明 */
  dueAt?: string;
  /** 提出猶予・延期の合意あり */
  grace?: boolean;
  /** 確認済みの窓口。無ければ督促案を作らない */
  contact?: { addressee: string; email: string };
};

export type ReceivedInvoice = {
  sourceId: string; // メールID＋添付ID など原本の出どころ
  vendorKey?: string;
  issuer: string;
  invoiceNumber?: string;
  accrualMonth?: string; // 計上月を確定できなければ空
  sha256?: string;
  amount?: number;
  pdfLink?: string;
  /** 訂正版・合算・前払など、仕訳候補にせず保留するもの */
  flags?: ('訂正' | '合算' | '前払' | '複数月' | '科目不明' | '税区分不明')[];
};

/** 確認済みの仕訳番号、または松清さんが登録済みと明示したもの。ファイル名だけの「計上済み_」は入れない */
export type BookedRecord = {
  vendorKey: string;
  accrualMonth: string;
  invoiceNumber?: string;
  amount?: number;
  sha256?: string;
  evidence: '仕訳番号' | '松清さん明示';
};

/** 請求書そのものではないが、督促を止める手がかり（取引先の返信、保留の指示、PDFの無い発行通知、既存の督促下書き） */
export type ReceiptSignal = {
  sourceId: string;
  vendorKey: string;
  accrualMonth?: string; // 対象月が分からない返信・保留も、その取引先の督促は止める
  kind: '返信' | '保留' | '通知のみ' | '下書きあり';
};

export type ExpectedStatus = '受領済' | '提出猶予' | '返信あり' | '保留' | '通知のみ' | '期限不明' | '期限前' | '未着' | '要確認';

export type ExpectedResult = { expected: ExpectedInvoice; status: ExpectedStatus; reason: string };

export type Candidate = { key: string; invoice: ReceivedInvoice; held: string[] };

/** 同じ請求書なら同じキー。ハッシュ優先、無ければ発行元＋請求番号＋計上月 */
export function invoiceKey(r: ReceivedInvoice): string {
  if (r.sha256) return `h:${r.sha256}`;
  if (r.invoiceNumber && r.accrualMonth) return `n:${norm(r.issuer)}:${norm(r.invoiceNumber)}:${r.accrualMonth}`;
  return `s:${r.sourceId}`;
}

function norm(s: string): string {
  return (s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

/** 再送・転送で重なった同じ原本を1件にする */
export function dedupeReceived(received: ReceivedInvoice[]): ReceivedInvoice[] {
  const seen = new Map<string, ReceivedInvoice>();
  for (const r of received) if (!seen.has(invoiceKey(r))) seen.set(invoiceKey(r), r);
  return [...seen.values()];
}

function sameVendor(r: ReceivedInvoice, vendorKey: string): boolean {
  return r.vendorKey === vendorKey;
}

export function isBooked(r: ReceivedInvoice, booked: BookedRecord[]): boolean {
  return booked.some((b) => {
    if (b.vendorKey !== r.vendorKey || b.accrualMonth !== r.accrualMonth) return false;
    if (!b.invoiceNumber || !r.invoiceNumber || norm(b.invoiceNumber) !== norm(r.invoiceNumber)) return false;
    if (b.amount != null && r.amount != null && b.amount !== r.amount) return false;
    if (b.sha256 && r.sha256 && b.sha256 !== r.sha256) return false;
    return true;
  });
}

/** 未計上候補（§3-1）。保留理由があるものも一覧には載せ、仕訳候補にはしない */
export function listCandidates(
  received: ReceivedInvoice[],
  booked: BookedRecord[],
  accrualMonth: string,
): Candidate[] {
  const unique = dedupeReceived(received);
  // 同じ発行元・請求番号で原本が違う＝訂正版・差替の可能性
  const versions = new Map<string, Set<string>>();
  for (const r of unique) {
    if (!r.invoiceNumber) continue;
    const k = `${norm(r.issuer)}:${norm(r.invoiceNumber)}`;
    versions.set(k, (versions.get(k) ?? new Set()).add(invoiceKey(r)));
  }
  return unique
    .filter((r) => r.accrualMonth === accrualMonth && !isBooked(r, booked))
    .map((r) => {
      const held: string[] = [...(r.flags ?? [])];
      if (!r.invoiceNumber) held.push('請求番号なし');
      if (r.invoiceNumber && (versions.get(`${norm(r.issuer)}:${norm(r.invoiceNumber)}`)?.size ?? 0) > 1) {
        held.push('同じ請求番号で原本が複数（訂正・差替の可能性）');
      }
      return { key: invoiceKey(r), invoice: r, held };
    });
}

/** 計上月を決められない受領 */
export function unresolvedReceived(received: ReceivedInvoice[]): ReceivedInvoice[] {
  return dedupeReceived(received).filter((r) => !r.accrualMonth);
}

function jstMinutes(s: string): number {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) / 60000;
}

/** 各取引先の今回の状態。督促案に回せるのは「未着」だけ */
export function classifyExpected(args: {
  expected: ExpectedInvoice[];
  received: ReceivedInvoice[];
  booked: BookedRecord[];
  fetchFailures: string[];
  signals?: ReceiptSignal[];
  now: string; // 日本時間 "YYYY-MM-DD HH:mm"
}): ExpectedResult[] {
  const unique = dedupeReceived(args.received);
  return args.expected.map((e) => {
    const got = unique.some((r) => sameVendor(r, e.vendorKey) && r.accrualMonth === e.accrualMonth)
      || args.booked.some((b) => b.vendorKey === e.vendorKey && b.accrualMonth === e.accrualMonth);
    if (got) return { expected: e, status: '受領済', reason: '受領または計上を確認済み' };
    if (e.grace) return { expected: e, status: '提出猶予', reason: '提出猶予・延期の合意あり' };
    const own = (args.signals ?? []).filter((s) => s.vendorKey === e.vendorKey && (s.accrualMonth == null || s.accrualMonth === e.accrualMonth));
    if (own.some((s) => s.kind === '返信')) return { expected: e, status: '返信あり', reason: '取引先から返信あり。督促しない' };
    if (own.some((s) => s.kind === '保留')) return { expected: e, status: '保留', reason: '保留の指示あり' };
    if (own.some((s) => s.kind === '通知のみ')) return { expected: e, status: '通知のみ', reason: '発行通知のみ。PDFを取得・照合するまで督促しない' };
    if (args.fetchFailures.length > 0) {
      return { expected: e, status: '要確認', reason: `取得できなかった経路あり（${args.fetchFailures.join('・')}）。未着と断定しない` };
    }
    if (unique.some((r) => sameVendor(r, e.vendorKey) && !r.accrualMonth)) {
      return { expected: e, status: '要確認', reason: '計上月を確定できない受領あり' };
    }
    if (!e.dueAt || Number.isNaN(jstMinutes(e.dueAt))) {
      return { expected: e, status: '期限不明', reason: '契約・提出合意で期限を裏付けられない' };
    }
    if (jstMinutes(args.now) <= jstMinutes(e.dueAt)) return { expected: e, status: '期限前', reason: `期限 ${e.dueAt}` };
    return { expected: e, status: '未着', reason: `期限 ${e.dueAt} を過ぎて未受領` };
  });
}
