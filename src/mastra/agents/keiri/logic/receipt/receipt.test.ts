import assert from 'node:assert/strict';
import test from 'node:test';
import { companyHolidays } from './calendar.js';
import { decideSlot } from './slots.js';
import { classifyExpected, dedupeReceived, listCandidates, type BookedRecord, type ExpectedInvoice, type ReceivedInvoice } from './reconcile.js';
import { dunningDraft, planReceiptReply } from './drafts.js';
import { emptyLedger, recordInternalReportDunning, runReceiptSlot, type ReceiptPorts } from '../../runners/receipt-check.js';

// 架空のカレンダー: 2027年を確定済みとして扱う（成人の日だけ載せる）
const CAL = { 2026: [] as string[], 2027: ['2027-01-11'] };

const acme: ExpectedInvoice = {
  vendorKey: 'acme', vendorName: '架空商事', accrualMonth: '2026-12',
  dueAt: '2027-01-04 11:00', contact: { addressee: '山田様', email: 'billing@acme.example' },
};
const beta: ExpectedInvoice = {
  vendorKey: 'beta', vendorName: 'ベータ工房', accrualMonth: '2026-12',
  dueAt: '2027-01-04 11:00', contact: { addressee: 'ベータ工房 経理部御中', email: 'keiri@beta.example' },
};
const gamma: ExpectedInvoice = { vendorKey: 'gamma', vendorName: 'ガンマ', accrualMonth: '2026-12', grace: true };
const delta: ExpectedInvoice = { vendorKey: 'delta', vendorName: 'デルタ', accrualMonth: '2026-12' };

const acmeInvoice: ReceivedInvoice = {
  sourceId: 'mail-1/att-1', vendorKey: 'acme', issuer: '架空商事', invoiceNumber: 'INV-001',
  accrualMonth: '2026-12', sha256: 'aaa', amount: 110000,
};

function ports(over: Partial<ReceiptPorts> = {}): ReceiptPorts {
  return {
    loadExpected: async () => [acme, beta, gamma, delta],
    loadReceived: async () => ({ invoices: [], failures: [] }),
    loadBooked: async () => [],
    ...over,
  };
}

test('休日: 年末年始・土日・祝日を除いて第1営業日を数える', () => {
  assert.equal(decideSlot('2027-01-04 12:00', CAL).kind, 'run'); // 1/1祝・1/2-3年始 → 1/4が第1営業日
  assert.equal(decideSlot('2027-01-01 12:00', CAL).kind, 'none');
  assert.equal(decideSlot('2026-12-29 12:00').kind, 'none'); // 年末
  assert.equal(decideSlot('2026-12-05 12:00').kind, 'none'); // 土曜
  const d = decideSlot('2026-12-01 16:05');
  assert.ok(d.kind === 'run' && d.slot === '第1営業日16:00' && d.accrualMonth === '2026-11');
  const d2 = decideSlot('2026-11-04 09:10'); // 11/2が第1、11/3祝、11/4が第2営業日
  assert.ok(d2.kind === 'run' && d2.slot === '第2営業日9:00');
});

test('休日: 会社の休日を確定できない年は保留', () => {
  const d = decideSlot('2027-01-04 12:00'); // 既定のカレンダーに2027年は無い
  assert.equal(d.kind, 'hold');
  assert.equal(companyHolidays(2027), null);
});

test('18:00は別枠、それ以外の時刻は枠外', () => {
  assert.equal(decideSlot('2026-12-01 18:00').kind, 'internal-report');
  assert.equal(decideSlot('2026-12-01 14:00').kind, 'none');
  assert.equal(decideSlot('2026-12-02 12:00').kind, 'none'); // 第2営業日は9:00だけ
});

test('同一請求書の再送で候補を増やさない', () => {
  const resent = { ...acmeInvoice, sourceId: 'mail-2/att-1' }; // 同じ原本の再送
  assert.equal(dedupeReceived([acmeInvoice, resent]).length, 1);
  assert.equal(listCandidates([acmeInvoice, resent], [], '2026-12').length, 1);
  // ハッシュが無くても発行元＋請求番号＋計上月が同じなら1件
  const a = { ...acmeInvoice, sha256: undefined }, b = { ...a, sourceId: 'mail-3/att-1' };
  assert.equal(listCandidates([a, b], [], '2026-12').length, 1);
});

test('同じ請求番号で原本が違うものは訂正の可能性として保留', () => {
  const fixed = { ...acmeInvoice, sourceId: 'mail-4/att-1', sha256: 'bbb' };
  const c = listCandidates([acmeInvoice, fixed], [], '2026-12');
  assert.equal(c.length, 2);
  assert.ok(c.every((x) => x.held.some((h) => h.includes('訂正'))));
});

test('計上済みは仕訳番号・明示の照合だけで外す', () => {
  const booked: BookedRecord[] = [{ vendorKey: 'acme', accrualMonth: '2026-12', invoiceNumber: 'INV-001', amount: 110000, evidence: '仕訳番号' }];
  assert.equal(listCandidates([acmeInvoice], booked, '2026-12').length, 0);
  const wrongAmount: BookedRecord[] = [{ ...booked[0], amount: 99 }];
  assert.equal(listCandidates([acmeInvoice], wrongAmount, '2026-12').length, 1);
});

test('受領済み・提出猶予・期限不明・期限前は督促案に回さない', () => {
  const r = classifyExpected({ expected: [acme, beta, gamma, delta], received: [acmeInvoice], booked: [], fetchFailures: [], now: '2027-01-04 12:00' });
  const by = Object.fromEntries(r.map((x) => [x.expected.vendorKey, x.status]));
  assert.deepEqual(by, { acme: '受領済', beta: '未着', gamma: '提出猶予', delta: '期限不明' });
  const early = classifyExpected({ expected: [beta], received: [], booked: [], fetchFailures: [], now: '2027-01-04 10:00' });
  assert.equal(early[0].status, '期限前');
});

test('受領データ取得失敗: 要確認にして督促案を作らず、枠も済みにしない', async () => {
  const res = await runReceiptSlot('2027-01-04 12:00', ports({ loadReceived: async () => { throw new Error('timeout'); } }), emptyLedger(), { calendar: CAL });
  assert.ok(res.ran);
  if (!res.ran) return;
  assert.deepEqual(res.fetchFailures, ['受領データ']);
  assert.equal(res.drafts.length, 0);
  assert.ok(res.statuses.filter((s) => !s.expected.grace).every((s) => s.status === '要確認'));
  assert.equal(res.ledger.doneSlots.length, 0);
  // 一部の経路だけ失敗した場合も未着と断定しない
  const partial = await runReceiptSlot('2027-01-04 12:00', ports({ loadReceived: async () => ({ invoices: [], failures: ['Drive'] }) }), emptyLedger(), { calendar: CAL });
  assert.ok(partial.ran && partial.drafts.length === 0 && partial.statuses.some((s) => s.reason.includes('Drive')));
});

test('下書きのみ作成: 状態は下書き、送る手段を持たない', async () => {
  const res = await runReceiptSlot('2027-01-04 12:00', ports({ loadReceived: async () => ({ invoices: [acmeInvoice], failures: [] }) }), emptyLedger(), { calendar: CAL });
  assert.ok(res.ran);
  if (!res.ran) return;
  assert.equal(res.drafts.length, 1);
  assert.equal(res.drafts[0].to, 'keiri@beta.example');
  assert.equal(res.drafts[0].state, '下書き');
  assert.equal(res.drafts[0].subject, '2026年12月分の請求書送付のお願い');
  assert.ok(res.drafts[0].body.startsWith('ベータ工房 経理部御中'));
  assert.equal(res.newCandidates.length, 1);
  assert.ok(!('send' in ports()));
});

test('確認済みの窓口が無ければ督促案を作らない', () => {
  assert.equal(dunningDraft({ ...beta, contact: undefined }), null);
});

test('差分: 次の枠では一覧済みの候補と督促済みの取引先を重ねない。受領後は一度だけ取り消しを知らせる', async () => {
  const p1 = ports({ loadReceived: async () => ({ invoices: [acmeInvoice], failures: [] }) });
  const r1 = await runReceiptSlot('2027-01-04 12:00', p1, emptyLedger(), { calendar: CAL });
  assert.ok(r1.ran);
  if (!r1.ran) return;
  const again = await runReceiptSlot('2027-01-04 12:30', p1, r1.ledger, { calendar: CAL });
  assert.equal(again.ran, false); // 同じ枠の再実行
  const r2 = await runReceiptSlot('2027-01-04 16:00', p1, r1.ledger, { calendar: CAL });
  assert.ok(r2.ran && r2.newCandidates.length === 0 && r2.drafts.length === 0);
  // 督促案のあとにベータから届いた
  const betaInvoice: ReceivedInvoice = { sourceId: 'mail-9/att-1', vendorKey: 'beta', issuer: 'ベータ工房', invoiceNumber: 'B-12', accrualMonth: '2026-12', sha256: 'ccc' };
  const p3 = ports({ loadReceived: async () => ({ invoices: [acmeInvoice, betaInvoice], failures: [] }) });
  if (!r2.ran) return;
  const r3 = await runReceiptSlot('2027-01-05 09:00', p3, r2.ledger, { calendar: CAL });
  assert.ok(r3.ran);
  if (!r3.ran) return;
  assert.deepEqual(r3.cancellations.map((c) => c.vendorName), ['ベータ工房']);
  assert.equal(r3.newCandidates.length, 1); // ベータの分だけ
});

test('18:00枠との重複防止: 18:00で督促下書き済みの取引先は重ねない', async () => {
  const ledger = recordInternalReportDunning(emptyLedger(), '2026-12', ['beta']);
  const res = await runReceiptSlot('2027-01-04 12:00', ports({ loadReceived: async () => ({ invoices: [acmeInvoice], failures: [] }) }), ledger, { calendar: CAL });
  assert.ok(res.ran);
  if (!res.ran) return;
  assert.equal(res.drafts.length, 0);
  assert.ok(res.noDraft.some((n) => n.vendorName === 'ベータ工房' && n.reason.includes('18:00')));
  // 18:00側から見ても、枠が作った取引先は記録されている
  const fresh = await runReceiptSlot('2027-01-04 12:00', ports({ loadReceived: async () => ({ invoices: [acmeInvoice], failures: [] }) }), emptyLedger(), { calendar: CAL });
  assert.ok(fresh.ran && fresh.ledger.dunned['2026-12'].some((d) => d.vendorKey === 'beta' && d.by === '第1営業日12:00'));
});

type Received = Awaited<ReturnType<ReceiptPorts['loadReceived']>>;
const betaLate: ReceivedInvoice = { sourceId: 'mail-10/att-1', vendorKey: 'beta', issuer: 'ベータ工房', invoiceNumber: 'B-12', accrualMonth: '2026-12', sha256: 'ddd' };

/** 呼ばれるたびに次の結果を返す（1回目が照合、2回目が下書き直前の取り直し） */
function sequence<T>(...results: (T | Error)[]): () => Promise<T> {
  let i = 0;
  return async () => {
    const r = results[Math.min(i++, results.length - 1)];
    if (r instanceof Error) throw r;
    return r;
  };
}

test('再照合: 下書き直前の取り直しで受領・窓口変更・既存下書きが分かれば作らない', async () => {
  const none: Received = { invoices: [acmeInvoice], failures: [] };
  const arrived = await runReceiptSlot('2027-01-04 12:00', ports({ loadReceived: sequence<Received>(none, { invoices: [acmeInvoice, betaLate], failures: [] }) }), emptyLedger(), { calendar: CAL });
  assert.ok(arrived.ran && arrived.drafts.length === 0);
  if (!arrived.ran) return;
  assert.ok(arrived.noDraft.some((n) => n.vendorName === 'ベータ工房' && n.reason === '再照合で受領済'));
  assert.deepEqual(arrived.ledger.dunned['2026-12'], []);
  assert.equal(arrived.ledger.doneSlots.length, 1);

  const moved = { ...beta, contact: { ...beta.contact!, email: 'new@beta.example' } };
  const changed = await runReceiptSlot('2027-01-04 12:00', ports({
    loadExpected: sequence([acme, beta], [acme, moved]),
    loadReceived: async () => none,
  }), emptyLedger(), { calendar: CAL });
  assert.ok(changed.ran && changed.drafts.length === 0 && changed.noDraft.some((n) => n.reason.includes('窓口')));

  const elsewhere = await runReceiptSlot('2027-01-04 12:00', ports({
    loadReceived: sequence<Received>(none, { ...none, signals: [{ sourceId: 'gmail-draft-1', vendorKey: 'beta', accrualMonth: '2026-12', kind: '下書きあり' as const }] }),
  }), emptyLedger(), { calendar: CAL });
  assert.ok(elsewhere.ran && elsewhere.drafts.length === 0 && elsewhere.noDraft.some((n) => n.reason.includes('既存の督促下書き')));
});

test('再照合: 取り直しに失敗したら下書きを作らず、枠も済みにしない', async () => {
  const none: Received = { invoices: [acmeInvoice], failures: [] };
  for (const second of [new Error('timeout'), { invoices: [], failures: ['Gmail'] }]) {
    const res = await runReceiptSlot('2027-01-04 12:00', ports({ loadReceived: sequence<Received>(none, second) }), emptyLedger(), { calendar: CAL });
    assert.ok(res.ran);
    if (!res.ran) return;
    assert.equal(res.drafts.length, 0);
    assert.ok(res.noDraft.some((n) => n.reason === '再照合で取得できない経路あり'));
    assert.equal(res.ledger.doneSlots.length, 0);
  }
});

test('返信・保留・発行通知のみは督促案に回さない。対象月不明の返信も止める', () => {
  const at = '2027-01-04 12:00';
  for (const [kind, status] of [['返信', '返信あり'], ['保留', '保留'], ['通知のみ', '通知のみ']] as const) {
    const r = classifyExpected({ expected: [beta], received: [], booked: [], fetchFailures: [], now: at,
      signals: [{ sourceId: 'm1', vendorKey: 'beta', accrualMonth: '2026-12', kind }] });
    assert.equal(r[0].status, status);
  }
  const noMonth = classifyExpected({ expected: [beta], received: [], booked: [], fetchFailures: [], now: at,
    signals: [{ sourceId: 'm2', vendorKey: 'beta', kind: '返信' }] });
  assert.equal(noMonth[0].status, '返信あり');
  // 期限ちょうどはまだ期限前
  assert.equal(classifyExpected({ expected: [beta], received: [], booked: [], fetchFailures: [], now: '2027-01-04 11:00' })[0].status, '期限前');
});

test('停止: 督促案のあとに返信・予定変更・予定除外があれば一度だけ知らせる。取得失敗だけでは止めない', async () => {
  const base = ports({ loadExpected: async () => [acme, beta], loadReceived: async () => ({ invoices: [acmeInvoice], failures: [] }) });
  const r1 = await runReceiptSlot('2027-01-04 12:00', base, emptyLedger(), { calendar: CAL });
  assert.ok(r1.ran && r1.drafts.length === 1);
  if (!r1.ran) return;

  const replied = await runReceiptSlot('2027-01-04 16:00', ports({ loadExpected: async () => [acme, beta],
    loadReceived: async () => ({ invoices: [acmeInvoice], failures: [], signals: [{ sourceId: 'm3', vendorKey: 'beta', kind: '返信' as const }] }) }), r1.ledger, { calendar: CAL });
  assert.ok(replied.ran);
  if (!replied.ran) return;
  assert.deepEqual(replied.cancellations, [{ vendorName: 'ベータ工房', accrualMonth: '2026-12', reason: '返信あり' }]);
  const once = await runReceiptSlot('2027-01-05 09:00', ports({ loadExpected: async () => [acme, beta],
    loadReceived: async () => ({ invoices: [acmeInvoice], failures: [], signals: [{ sourceId: 'm3', vendorKey: 'beta', kind: '返信' as const }] }) }), replied.ledger, { calendar: CAL });
  assert.ok(once.ran && once.cancellations.length === 0 && once.drafts.length === 0);

  const extended = await runReceiptSlot('2027-01-04 16:00', ports({ loadExpected: async () => [acme, { ...beta, dueAt: '2027-01-10 17:00' }],
    loadReceived: async () => ({ invoices: [acmeInvoice], failures: [] }) }), r1.ledger, { calendar: CAL });
  assert.ok(extended.ran && extended.cancellations[0]?.reason === '期限・窓口の変更');

  const removed = await runReceiptSlot('2027-01-04 16:00', ports({ loadExpected: async () => [acme],
    loadReceived: async () => ({ invoices: [acmeInvoice], failures: [] }) }), r1.ledger, { calendar: CAL });
  assert.ok(removed.ran && removed.cancellations[0]?.reason === '受領予定から除外');

  const failed = await runReceiptSlot('2027-01-04 16:00', ports({ loadExpected: async () => [acme, beta],
    loadReceived: async () => ({ invoices: [], failures: ['Drive'] }) }), r1.ledger, { calendar: CAL });
  assert.ok(failed.ran && failed.cancellations.length === 0);
});

test('受領返信: 不備・未保存・宛名不明は保留、同一版の再送は作らない、作るのは下書きだけ', () => {
  const ok = { sourceKey: 'acme:INV-001:v1', savedVerified: true, defects: [], contact: { addressee: '山田様', email: 'billing@acme.example' } };
  const p = planReceiptReply(ok, new Set());
  assert.ok(p.kind === 'draft' && p.draft.state === '下書き' && p.draft.body.startsWith('山田様'));
  assert.equal(planReceiptReply(ok, new Set(['acme:INV-001:v1'])).kind, 'skip');
  assert.equal(planReceiptReply({ ...ok, defects: ['口座変更の記載'] }, new Set()).kind, 'hold');
  assert.equal(planReceiptReply({ ...ok, savedVerified: false }, new Set()).kind, 'hold');
  assert.equal(planReceiptReply({ ...ok, contact: undefined }, new Set()).kind, 'hold');
});
