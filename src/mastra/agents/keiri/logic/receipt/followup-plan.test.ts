import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main } from '../../runners/receipt-followup-preview.js';
import type { FollowupLedger, FollowupSnapshot } from './followup-plan.js';
import { runReceiptFollowup } from './followup-plan.js';

const now = '2027-01-04 12:00';
const calendar = { 2027: ['2027-01-11'] };
const ym = '2026-12';
const row = { vendorKey: 'alpha', vendorName: '架空法人', accrualMonth: ym,
  mode: 'external' as const, ruleRef: '提出合意-1', dueAt: '2027-01-04 11:30', amount: 10000,
  contact: { addressee: '架空法人御中', email: 'invoice@example.invalid' } };

let snapshotSequence = 0;
function snap(): FollowupSnapshot {
  return { snapshotId: 'test-' + ++snapshotSequence, accrualMonth: ym, expected: [{ ...row }], sources: {
    notion: { status: 'complete', checkedAt: now, records: [] },
    drive: { status: 'complete', checkedAt: now, records: [] },
    gmail: { status: 'complete', checkedAt: now, records: [] },
    mf: { status: 'complete', checkedAt: now, records: [] },
  } };
}
function run(input = snap(), recheck = snap(), ledger: FollowupLedger = {}, at = now) {
  return runReceiptFollowup({ input, recheck: async () => ({ ...recheck, snapshotId: 'test-recheck-' + ++snapshotSequence }), ledger, now: at, calendar });
}
test('CLI: confirmed overdue produces local draft only; passing prior ledger prevents duplicate', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'receipt-followup-test-'));
  try {
    const first = join(dir, 'first.json'), second = join(dir, 'second.json'), ledger = join(dir, 'ledger.json');
    writeFileSync(first, JSON.stringify(snap())); writeFileSync(second, JSON.stringify(snap()));
    const args = ['--now-jst', now, '--snapshot', first, '--recheck', second, '--calendar', join(dir, 'calendar.json')];
    writeFileSync(join(dir, 'calendar.json'), JSON.stringify(calendar));
    let out = '';
    await main(args, (s) => { out = s; });
    const res = JSON.parse(out);
    assert.equal(res.drafts[0].state, '下書き');
    assert.equal(res.drafts[0].to, row.contact.email);
    writeFileSync(ledger, JSON.stringify(res.ledger));
    await main([...args, '--ledger', ledger], (s) => { out = s; });
    assert.deepEqual(JSON.parse(out).drafts, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('¥1 discrepancy is recorded but verified receipt on the recheck stops reminders', async () => {
  const late = snap();
  late.sources.drive.records.push({ evidenceId: 'original-late', vendorKey: 'alpha', accrualMonth: ym, kind: 'invoice_pdf', amount: 10001 });
  const r = await run(snap(), late);
  assert.deepEqual(r.drafts, []);
  assert.deepEqual(r.decisions, [{ caseKey: ym + ':alpha', state: '受領済', issue: '予定額と受領額の差を要照合' }]);
  const active = (await run()).ledger;
  const later = await run(snap(), late, active, '2027-01-04 12:02');
  assert.equal(later.cancellations[0].reason, '受領済');
  assert.equal((await run(snap(), snap(), later.ledger)).drafts.length, 0);
});

test('reply/hold outside scheduled window and notice without PDF all suppress and revoke drafts', async () => {
  for (const kind of ['reply', 'hold', 'invoice_notice'] as const) {
    const fresh = snap();
    fresh.sources[kind === 'hold' ? 'notion' : 'gmail'].records.push({ evidenceId: 'msg1', vendorKey: 'alpha', accrualMonth: ym, kind });
    const r = await run(snap(), fresh, (await run()).ledger, '2027-01-04 12:02');
    assert.equal(r.drafts.length, 0);
    assert.equal(r.cancellations.length, 1);
  }
  const fresh = snap();
  fresh.sources.gmail.records.push({ evidenceId: 'msg2', vendorKey: 'alpha', kind: 'reply' });
  const r = await run(snap(), fresh, (await run()).ledger, '2027-01-04 13:01');
  assert.equal(r.cancellations[0].reason, '返信待ち');
});

test('self-issued, no invoice expected, external draft and incomplete source are never prompted', async () => {
  const s = snap();
  s.expected[0].mode = 'internal';
  assert.equal((await run(s, s)).decisions[0].state, '自社作成');
  assert.equal((await run(s, s)).drafts.length, 0);
  s.expected[0].mode = 'not_required';
  assert.equal((await run(s, s)).decisions[0].state, '請求なし');
  s.expected[0].mode = 'external';
  s.sources.notion.records.push({ evidenceId: '18h', vendorKey: 'alpha', kind: 'draft_exists', accrualMonth: ym });
  assert.equal((await run(s, s)).drafts.length, 0);
  s.sources.notion.records.length = 0;
  s.sources.mf.status = 'incomplete';
  assert.equal((await run(s, s)).decisions[0].state, '要確認');
  assert.equal((await run(s, s)).drafts.length, 0);
});

test('missing/stale evidence, period unknown, changed target, exact deadline and 18:00 fail closed', async () => {
  const stale = snap();
  stale.sources.drive.checkedAt = '2027-01-04 11:44';
  assert.equal((await run(stale, stale)).drafts.length, 0);
  const replay = snap();
  assert.equal((await runReceiptFollowup({ input: replay, recheck: async () => replay, ledger: {}, calendar, now })).snapshotStatus, '再確認未完了');
  const unknown = snap();
  unknown.sources.gmail.records.push({ evidenceId: 'unknown', vendorKey: 'alpha', kind: 'invoice_pdf' });
  assert.equal((await run(snap(), unknown)).drafts.length, 0);
  const changed = snap();
  changed.expected[0].contact = { ...row.contact, email: 'different@example.invalid' };
  assert.equal((await run(snap(), changed)).drafts.length, 0);
  const same = snap();
  same.expected[0].dueAt = now;
  assert.equal((await run(same, same)).drafts.length, 0);
  assert.equal((await run(snap(), snap(), {}, '2027-01-04 18:00')).drafts.length, 0);
  assert.equal((await runReceiptFollowup({ input: snap(), recheck: async () => { throw new Error('failed'); }, ledger: {}, calendar, now })).snapshotStatus, '再確認未完了');
});
