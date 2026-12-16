// 受領請求書の月初確認（手順書§3）。第1営業日12:00・16:00、第2営業日9:00に、前月計上分の差分を扱う。
// 未計上候補の一覧と、期限が来た未着分の督促下書きまで。MF登録・振込・メール送信はしない。
// 第1営業日18:00の社内未着報告（§2）は別枠。そちらが作った督促下書きは recordInternalReportDunning で台帳に残し、ここでは重ねない。
// 督促下書きは、作る直前に取得元をすべて取り直し、同じ条件のまま未着と確認できたものだけ出す。
// 取得元は注入する。実データの接続（契約一覧・Gmail・Drive・MF）はまだ無く、定期実行にも載せていない。

import { decideSlot, INTERNAL_REPORT_SLOT, type SlotDecision, type SlotName } from '../logic/receipt/slots.js';
import {
  classifyExpected,
  listCandidates,
  unresolvedReceived,
  type BookedRecord,
  type Candidate,
  type ExpectedInvoice,
  type ExpectedResult,
  type ExpectedStatus,
  type ReceiptSignal,
  type ReceivedInvoice,
} from '../logic/receipt/reconcile.js';
import { dunningDraft, dunningKey, type Draft } from '../logic/receipt/drafts.js';

export type ReceiptPorts = {
  loadExpected(accrualMonth: string): Promise<ExpectedInvoice[]>;
  loadReceived(accrualMonth: string): Promise<{ invoices: ReceivedInvoice[]; failures: string[]; signals?: ReceiptSignal[] }>;
  loadBooked(accrualMonth: string): Promise<BookedRecord[]>;
};

export type DunnedBy = SlotName | typeof INTERNAL_REPORT_SLOT;

export type ReceiptLedger = {
  doneSlots: string[];
  listed: Record<string, string[]>; // 月 → 一覧に出した候補キー
  /** 月 → 督促下書きを作った取引先。terms は作成時の期限・窓口（18:00枠の記録には無い） */
  dunned: Record<string, { vendorKey: string; by: DunnedBy; terms?: string }[]>;
  cancelled: string[]; // 取り消しを知らせた督促キー
};

export function emptyLedger(): ReceiptLedger {
  return { doneSlots: [], listed: {}, dunned: {}, cancelled: [] };
}

export type ReceiptRun =
  | { ran: false; decision: SlotDecision; note: string; ledger: ReceiptLedger }
  | {
      ran: true;
      decision: Extract<SlotDecision, { kind: 'run' }>;
      newCandidates: Candidate[];
      unresolved: ReceivedInvoice[];
      statuses: ExpectedResult[];
      drafts: Draft[];
      noDraft: { vendorName: string; reason: string }[];
      cancellations: { vendorName: string; accrualMonth: string; reason: string }[];
      fetchFailures: string[];
      ledger: ReceiptLedger;
    };

type Snapshot = {
  expected: ExpectedInvoice[];
  received: ReceivedInvoice[];
  booked: BookedRecord[];
  signals: ReceiptSignal[];
  failures: string[];
};

async function load(ports: ReceiptPorts, month: string): Promise<Snapshot> {
  const [expected, booked] = await Promise.all([ports.loadExpected(month), ports.loadBooked(month)]);
  try {
    const r = await ports.loadReceived(month);
    return { expected, booked, received: r.invoices, signals: r.signals ?? [], failures: r.failures };
  } catch {
    return { expected, booked, received: [], signals: [], failures: ['受領データ'] };
  }
}

function classify(s: Snapshot, now: string): ExpectedResult[] {
  return classifyExpected({ expected: s.expected, received: s.received, booked: s.booked, fetchFailures: s.failures, signals: s.signals, now });
}

function terms(e: ExpectedInvoice): string {
  return JSON.stringify([e.dueAt ?? null, e.grace ?? false, e.contact?.addressee ?? null, e.contact?.email ?? null]);
}

function hasDraftElsewhere(s: Snapshot, e: ExpectedInvoice): boolean {
  return s.signals.some((x) => x.kind === '下書きあり' && x.vendorKey === e.vendorKey && (x.accrualMonth == null || x.accrualMonth === e.accrualMonth));
}

// 督促案を作ったあとにこの状態になったら、その案は使わない
const STOP: ExpectedStatus[] = ['受領済', '提出猶予', '返信あり', '保留', '通知のみ', '期限不明', '期限前'];

/** 18:00枠が督促下書きを作った取引先を台帳に残す（同じ取引先・対象月の案を重ねないため） */
export function recordInternalReportDunning(
  ledger: ReceiptLedger,
  accrualMonth: string,
  vendorKeys: string[],
): ReceiptLedger {
  const cur = ledger.dunned[accrualMonth] ?? [];
  const add = vendorKeys.filter((v) => !cur.some((d) => d.vendorKey === v)).map((vendorKey) => ({ vendorKey, by: INTERNAL_REPORT_SLOT as DunnedBy }));
  return { ...ledger, dunned: { ...ledger.dunned, [accrualMonth]: [...cur, ...add] } };
}

export async function runReceiptSlot(
  nowJst: string,
  ports: ReceiptPorts,
  ledger: ReceiptLedger,
  opts: { calendar?: Record<number, string[]> } = {},
): Promise<ReceiptRun> {
  const decision = decideSlot(nowJst, opts.calendar);
  if (decision.kind === 'internal-report') {
    return { ran: false, decision, note: '第1営業日18:00の社内未着報告は別枠', ledger };
  }
  if (decision.kind !== 'run') return { ran: false, decision, note: decision.reason, ledger };
  if (ledger.doneSlots.includes(decision.slotKey)) {
    return { ran: false, decision, note: `${decision.slotKey} は実行済み`, ledger };
  }

  const month = decision.accrualMonth;
  const first = await load(ports, month);
  const fetchFailures = first.failures;

  // 前回までに一覧へ出したものは除き、差分だけ
  const listed = new Set(ledger.listed[month] ?? []);
  const candidates = listCandidates(first.received, first.booked, month);
  const newCandidates = candidates.filter((c) => !listed.has(c.key));

  const statuses = classify(first, nowJst);
  const dunned = ledger.dunned[month] ?? [];
  const noDraft: { vendorName: string; reason: string }[] = [];
  const pending: Draft[] = [];
  for (const s of statuses.filter((x) => x.status === '未着')) {
    const prev = dunned.find((d) => d.vendorKey === s.expected.vendorKey);
    if (prev) {
      noDraft.push({ vendorName: s.expected.vendorName, reason: `督促案は作成済み（${prev.by}）` });
      continue;
    }
    if (hasDraftElsewhere(first, s.expected)) {
      noDraft.push({ vendorName: s.expected.vendorName, reason: '既存の督促下書きあり' });
      continue;
    }
    const d = dunningDraft(s.expected);
    if (!d) {
      noDraft.push({ vendorName: s.expected.vendorName, reason: '確認済みの宛名・宛先がない' });
      continue;
    }
    pending.push(d);
  }

  // 下書きを出す直前に取り直し、同じ条件のまま未着のものだけ残す
  let recheckFailed = false;
  const drafts: Draft[] = [];
  const newDunned: { vendorKey: string; by: DunnedBy; terms: string }[] = [];
  if (pending.length > 0) {
    const fresh = await load(ports, month).catch(() => undefined);
    recheckFailed = !fresh || fresh.failures.length > 0;
    const freshStatuses = fresh && !recheckFailed ? classify(fresh, nowJst) : [];
    for (const d of pending) {
      const before = statuses.find((s) => dunningKey(s.expected.vendorKey, month) === d.key)!.expected;
      const after = freshStatuses.find((s) => s.expected.vendorKey === before.vendorKey);
      let reason: string | undefined;
      if (recheckFailed) reason = '再照合で取得できない経路あり';
      else if (!after) reason = '再照合で受領予定から外れた';
      else if (terms(after.expected) !== terms(before)) reason = '再照合で期限・窓口が変わった';
      else if (after.status !== '未着') reason = `再照合で${after.status}`;
      else if (hasDraftElsewhere(fresh!, before)) reason = '再照合で既存の督促下書きを確認';
      if (reason) {
        noDraft.push({ vendorName: before.vendorName, reason });
        continue;
      }
      drafts.push(d);
      newDunned.push({ vendorKey: before.vendorKey, by: decision.slot, terms: terms(before) });
    }
  }

  // 督促案のあとに受領・返信・保留・予定変更などがあれば、その案は使わないことを一度だけ知らせる。
  // 取得に失敗した回の「要確認」では止めない（次の回に取り直す）
  const cancellations: { vendorName: string; accrualMonth: string; reason: string }[] = [];
  const cancelledKeys: string[] = [];
  for (const d of dunned) {
    const key = dunningKey(d.vendorKey, month);
    if (ledger.cancelled.includes(key)) continue;
    const s = statuses.find((x) => x.expected.vendorKey === d.vendorKey);
    let reason: string | undefined;
    if (!s) reason = '受領予定から除外';
    else if (d.terms && terms(s.expected) !== d.terms) reason = '期限・窓口の変更';
    else if (STOP.includes(s.status) || (s.status === '要確認' && fetchFailures.length === 0)) reason = s.status;
    if (!reason) continue;
    cancellations.push({ vendorName: s?.expected.vendorName ?? d.vendorKey, accrualMonth: month, reason });
    cancelledKeys.push(key);
  }

  const next: ReceiptLedger = {
    // 取得や再照合に失敗した回は済みにしない（同じ枠のうちに取り直せる）
    doneSlots: fetchFailures.length > 0 || recheckFailed ? ledger.doneSlots : [...ledger.doneSlots, decision.slotKey],
    listed: { ...ledger.listed, [month]: [...listed, ...newCandidates.map((c) => c.key)] },
    dunned: { ...ledger.dunned, [month]: [...dunned, ...newDunned] },
    cancelled: [...ledger.cancelled, ...cancelledKeys],
  };

  return {
    ran: true,
    decision,
    newCandidates,
    unresolved: unresolvedReceived(first.received),
    statuses,
    drafts,
    noDraft,
    cancellations,
    fetchFailures,
    ledger: next,
  };
}
