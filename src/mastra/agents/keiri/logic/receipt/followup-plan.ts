import { z } from 'zod';
import { decideSlot } from './slots.js';
import { dunningDraft, dunningKey, type Draft } from './drafts.js';

const key = z.string().regex(/^[A-Za-z0-9._-]{1,120}$/);
const line = z.string().trim().min(1).max(300).refine((s) => !/[\x00-\x1f\x7f]/.test(s), 'single line expected');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
function millis(s: string): number {
  const ms = Date.parse(s.replace(' ', 'T') + ':00+09:00');
  if (!Number.isFinite(ms)) return NaN;
  const roundTrip = new Date(ms + 9 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
  return roundTrip === s ? ms : NaN;
}
const time = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/).refine((s) => !Number.isNaN(millis(s)), 'valid JST minute expected');
const amount = z.number().int().nonnegative();
const contact = z.object({ addressee: line, email: z.string().email().max(254) }).strict();
const expectation = z.object({
  vendorKey: key,
  vendorName: line,
  accrualMonth: month,
  mode: z.enum(['external', 'internal', 'not_required']),
  ruleRef: line,
  dueAt: time.optional(),
  amount: amount.optional(),
  contact: contact.optional(),
}).strict();

const mark = z.object({
  evidenceId: line,
  vendorKey: key.optional(),
  accrualMonth: month.optional(),
  kind: z.enum(['invoice_pdf', 'invoice_notice', 'reply', 'hold', 'booked', 'draft_exists']),
  amount: amount.optional(),
}).strict();

const evidence = z.object({
  status: z.enum(['complete', 'incomplete']),
  checkedAt: time,
  records: z.array(mark).max(20000),
}).strict();

export const followupSnapshotSchema = z.object({
  snapshotId: key,
  accrualMonth: month,
  expected: z.array(expectation).max(3000),
  sources: z.object({ notion: evidence, gmail: evidence, drive: evidence, mf: evidence }).strict(),
}).strict().superRefine((s, ctx) => {
  const keys = new Set<string>();
  const allowedKinds: Record<keyof typeof s.sources, Set<z.infer<typeof mark>['kind']>> = {
    notion: new Set(['hold', 'reply', 'draft_exists']),
    gmail: new Set(['invoice_pdf', 'invoice_notice', 'reply', 'draft_exists']),
    drive: new Set(['invoice_pdf', 'invoice_notice']),
    mf: new Set(['booked']),
  };
  for (const source of Object.keys(s.sources) as (keyof typeof s.sources)[]) {
    if (s.sources[source].records.some(r => !allowedKinds[source].has(r.kind))) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '照合元と証跡の種類が一致しません' });
    }
  }
  for (const e of s.expected) {
    if (e.accrualMonth !== s.accrualMonth || keys.has(e.vendorKey)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '同じ取引先・計上月の予定が重複、または対象月が不一致です' });
    }
    keys.add(e.vendorKey);
  }
});

export const followupLedgerSchema = z.record(z.string().regex(/^\d{4}-(0[1-9]|1[0-2]):[A-Za-z0-9._-]{1,120}$/), z.object({
  state: z.enum(['下書きあり', '停止']),
  reason: line.optional(),
}).strict());

export type FollowupSnapshot = z.infer<typeof followupSnapshotSchema>;
export type FollowupLedger = z.infer<typeof followupLedgerSchema>;
type Row = FollowupSnapshot['expected'][number];
type Evidence = z.infer<typeof mark>;
type Decision = {
  caseKey: string;
  state: '自社作成' | '請求なし' | '受領済' | '計上済' | '返信待ち' | '保留' | '通知のみ' | '要確認' | '期限前' | '未着';
  issue?: string;
};
const FRESH_MIN = 15;

function matching(records: Evidence[], row: Row): Evidence[] {
  return records.filter((r) => r.vendorKey === row.vendorKey && (r.accrualMonth == null || r.accrualMonth === row.accrualMonth));
}

function decide(row: Row, snap: FollowupSnapshot, now: string): Decision {
  const caseKey = dunningKey(row.vendorKey, row.accrualMonth);
  const mk = (state: Decision['state'], issue?: string): Decision => ({ caseKey, state, ...(issue ? { issue } : {}) });
  if (row.mode === 'internal') return mk('自社作成');
  if (row.mode === 'not_required') return mk('請求なし');
  const allRecords = Object.values(snap.sources).flatMap((s) => s.records);
  const own = matching(allRecords, row);
  const verified = own.filter((r) => r.accrualMonth === row.accrualMonth);
  const invoiceRecords = verified.filter((r) => r.kind === 'invoice_pdf' || r.kind === 'booked');
  const discrepancy = row.amount != null && invoiceRecords.some((r) => r.amount != null && r.amount !== row.amount);
  if (invoiceRecords.some((r) => r.kind === 'invoice_pdf')) return mk('受領済', discrepancy ? '予定額と受領額の差を要照合' : undefined);
  if (invoiceRecords.some((r) => r.kind === 'booked')) return mk('計上済', discrepancy ? '予定額と計上額の差を要照合' : undefined);
  if (own.some((r) => r.kind === 'reply')) return mk('返信待ち');
  if (own.some((r) => r.kind === 'hold')) return mk('保留');
  if (own.some((r) => r.kind === 'invoice_notice')) return mk('通知のみ', 'PDFを取得・照合するまで督促しない');
  if (own.some((r) => r.accrualMonth == null && (r.kind === 'invoice_pdf' || r.kind === 'booked'))) return mk('要確認', '該当取引先に対象月不明の受領・計上証跡あり');
  if (allRecords.some((r) => !r.vendorKey && (r.accrualMonth == null || r.accrualMonth === row.accrualMonth))) return mk('要確認', '対象月に取引先が未照合の証跡あり');
  const incomplete = Object.entries(snap.sources).filter(([, s]) => {
    const minutes = (millis(now) - millis(s.checkedAt)) / 60_000;
    return s.status !== 'complete' || minutes < 0 || minutes > FRESH_MIN;
  }).map(([source]) => source);
  if (incomplete.length) return mk('要確認', '取得未確定・鮮度不足：' + incomplete.join('、'));
  if (!row.dueAt) return mk('要確認', '提出期限の根拠なし');
  if (millis(now) <= millis(row.dueAt)) return mk('期限前');
  return mk('未着');
}

function sameTerms(old: Row, fresh: Row) {
  // Formatted and compared via the validated schema so property order is stable.
  return JSON.stringify(old) === JSON.stringify(fresh);
}
const cancelStates = new Set<Decision['state']>(['自社作成', '請求なし', '受領済', '計上済', '返信待ち', '保留', '通知のみ', '要確認', '期限前']);

/** The producer must recollect all four sources for the second snapshot. No sending/draft API exists. */
export async function runReceiptFollowup(args: {
  now: string;
  calendar?: Record<number, string[]>;
  input: FollowupSnapshot;
  recheck: () => Promise<FollowupSnapshot>;
  ledger: FollowupLedger;
}) {
  const now = time.parse(args.now);
  const before = followupSnapshotSchema.parse(args.input);
  const ledger: FollowupLedger = followupLedgerSchema.parse(args.ledger);
  const slot = decideSlot(now, args.calendar);
  const fresh = await args.recheck().then((x) => followupSnapshotSchema.parse(x)).catch(() => undefined);
  if (!fresh || fresh.accrualMonth !== before.accrualMonth || fresh.snapshotId === before.snapshotId
    || (Object.keys(before.sources) as (keyof typeof before.sources)[]).some((k) =>
      millis(fresh.sources[k].checkedAt) < millis(before.sources[k].checkedAt))) {
    // No writable effect, but any existing draft for this month must not be used without a fresh check.
    return { slot, snapshotStatus: '再確認未完了' as const, decisions: [], drafts: [], cancellations: [], ledger };
  }
  const allowDraft = slot.kind === 'run' && slot.accrualMonth === before.accrualMonth;
  const prior = new Map(before.expected.map((r) => [r.vendorKey, r]));
  const current = new Map(fresh.expected.map((r) => [r.vendorKey, r]));
  const decisions: Decision[] = [];
  const drafts: Draft[] = [];
  const cancellations: { caseKey: string; reason: string }[] = [];
  for (const [caseKey, flag] of Object.entries(ledger)) {
    if (!caseKey.startsWith(fresh.accrualMonth + ':') || flag.state !== '下書きあり') continue;
    const vendorKey = caseKey.slice(fresh.accrualMonth.length + 1);
    const r = current.get(vendorKey);
    const d = r ? decide(r, fresh, now) : undefined;
    if (!r || !prior.get(vendorKey) || !sameTerms(prior.get(vendorKey)!, r) || (d && cancelStates.has(d.state))) {
      const reason = !r ? '受領予定から除外' : !d || !cancelStates.has(d.state) ? '受領予定の条件変更' : d.state;
      cancellations.push({ caseKey, reason });
      ledger[caseKey] = { state: '停止', reason };
    }
  }
  for (const row of fresh.expected) {
    const d = decide(row, fresh, now);
    const old = prior.get(row.vendorKey);
    decisions.push(d);
    if (!allowDraft || !old || !sameTerms(old, row) || d.state !== '未着' || ledger[d.caseKey]) continue;
    // 18:00 slot or another operator may already have a draft under the same vendor/month.
    if (Object.values(fresh.sources).some((s) => s.records.some((r) =>
      r.kind === 'draft_exists' && r.vendorKey === row.vendorKey && r.accrualMonth === row.accrualMonth))) continue;
    if (decide(old, before, now).state !== '未着') continue;
    const draft = dunningDraft(row);
    if (!draft) continue;
    drafts.push(draft);
    ledger[d.caseKey] = { state: '下書きあり' };
  }
  return { slot, snapshotStatus: '再確認済み' as const, decisions, drafts, cancellations, ledger };
}
