// 受領請求書の月初確認（手順書§3）。第1営業日12:00・16:00、第2営業日9:00に、前月計上分の差分を扱う。
// 未計上候補の一覧と、期限が来た未着分の督促下書きまで。MF登録・振込・メール送信はしない。
// 第1営業日18:00の社内未着報告（§2）は別枠。そちらが作った督促下書きは recordInternalReportDunning で台帳に残し、ここでは重ねない。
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
  type ReceivedInvoice,
} from '../logic/receipt/reconcile.js';
import { dunningDraft, dunningKey, type Draft } from '../logic/receipt/drafts.js';

export type ReceiptPorts = {
  loadExpected(accrualMonth: string): Promise<ExpectedInvoice[]>;
  loadReceived(accrualMonth: string): Promise<{ invoices: ReceivedInvoice[]; failures: string[] }>;
  loadBooked(accrualMonth: string): Promise<BookedRecord[]>;
};

export type DunnedBy = SlotName | typeof INTERNAL_REPORT_SLOT;

export type ReceiptLedger = {
  doneSlots: string[];
  listed: Record<string, string[]>;                              // 月 → 一覧に出した候補キー
  dunned: Record<string, { vendorKey: string; by: DunnedBy }[]>; // 月 → 督促下書きを作った取引先
  cancelled: string[];                                           // 取り消しを知らせた督促キー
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
      cancellations: { vendorName: string; accrualMonth: string }[];
      fetchFailures: string[];
      ledger: ReceiptLedger;
    };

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
  const [expected, booked] = await Promise.all([ports.loadExpected(month), ports.loadBooked(month)]);
  let received: ReceivedInvoice[] = [];
  let fetchFailures: string[] = [];
  try {
    const r = await ports.loadReceived(month);
    received = r.invoices;
    fetchFailures = r.failures;
  } catch {
    fetchFailures = ['受領データ'];
  }

  // 前回までに一覧へ出したものは除き、差分だけ
  const listed = new Set(ledger.listed[month] ?? []);
  const candidates = listCandidates(received, booked, month);
  const newCandidates = candidates.filter((c) => !listed.has(c.key));

  const statuses = classifyExpected({ expected, received, booked, fetchFailures, now: nowJst });
  const dunned = ledger.dunned[month] ?? [];
  const drafts: Draft[] = [];
  const newDunned: { vendorKey: string; by: DunnedBy }[] = [];
  const noDraft: { vendorName: string; reason: string }[] = [];
  for (const s of statuses.filter((x) => x.status === '未着')) {
    const prev = dunned.find((d) => d.vendorKey === s.expected.vendorKey);
    if (prev) {
      noDraft.push({ vendorName: s.expected.vendorName, reason: `督促案は作成済み（${prev.by}）` });
      continue;
    }
    const d = dunningDraft(s.expected);
    if (!d) {
      noDraft.push({ vendorName: s.expected.vendorName, reason: '確認済みの宛名・宛先がない' });
      continue;
    }
    drafts.push(d);
    newDunned.push({ vendorKey: s.expected.vendorKey, by: decision.slot });
  }

  // 督促案のあとに受領したものは、取り消しを一度だけ知らせる
  const cancelled = statuses
    .filter((s) => s.status === '受領済')
    .filter((s) => dunned.some((d) => d.vendorKey === s.expected.vendorKey))
    .filter((s) => !ledger.cancelled.includes(dunningKey(s.expected.vendorKey, month)));

  const next: ReceiptLedger = {
    // 取得に失敗した回は済みにしない（同じ枠のうちに取り直せる）
    doneSlots: fetchFailures.length > 0 ? ledger.doneSlots : [...ledger.doneSlots, decision.slotKey],
    listed: { ...ledger.listed, [month]: [...listed, ...newCandidates.map((c) => c.key)] },
    dunned: { ...ledger.dunned, [month]: [...dunned, ...newDunned] },
    cancelled: [...ledger.cancelled, ...cancelled.map((s) => dunningKey(s.expected.vendorKey, month))],
  };

  return {
    ran: true,
    decision,
    newCandidates,
    unresolved: unresolvedReceived(received),
    statuses,
    drafts,
    noDraft,
    cancellations: cancelled.map((s) => ({ vendorName: s.expected.vendorName, accrualMonth: month })),
    fetchFailures,
    ledger: next,
  };
}
