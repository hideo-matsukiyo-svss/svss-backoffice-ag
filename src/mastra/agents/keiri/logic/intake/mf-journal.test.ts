import assert from 'node:assert/strict';
import test from 'node:test';
import { commitApproved, type LedgerItem } from './confirm.js';
import { createAccountingClient, exchangeApiKey } from './mf-client.js';
import { buildJournalRequest, journalMemo } from './mf-journal.js';
import { createMfPoster } from './mf-poster.js';
import { runJournalIntake } from '../../runners/journal-intake.js';

const draft = {
  transactionDate: '2026-07-31',
  remark: '2026年7月分業務委託料',
  debit: { accountId: 'debit-id', taxId: 'tax-10', amount: 550000, invoiceKind: 'INVOICE_KIND_QUALIFIED' as const },
  credit: { accountId: 'credit-id', taxId: 'tax-out', amount: 550000, invoiceKind: 'INVOICE_KIND_NOT_TARGET' as const },
};

test('科目IDが無い仕訳は作らない', () => {
  assert.throws(() => buildJournalRequest('vendor_invoice_email|m', {
    ...draft,
    debit: { ...draft.debit, accountId: '' },
  }), /借方の科目IDがありません/);
});

test('仕訳は冪等キーをメモに入れて本登録の形にする', () => {
  const body = buildJournalRequest('vendor_invoice_email|m', draft);
  assert.equal(body.journal.memo, journalMemo('vendor_invoice_email|m'));
  assert.equal(body.journal.journal_type, 'journal_entry');
  assert.equal(body.journal.branches[0].debitor.value, 550000);
  assert.equal(body.journal.branches[0].creditor.invoice_kind, 'INVOICE_KIND_NOT_TARGET');
});

test('APIキーをJWTに換え、同じメモの仕訳があれば作り直さない', async () => {
  const calls: string[] = [];
  const fetchImpl = async (input: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${input}`);
    if (input.endsWith('/auth/exchange')) {
      return new Response(JSON.stringify({ access_token: 'jwt-1', expires_in: 3600 }), { status: 200 });
    }
    if (input.includes('/api/v3/journals?') && (init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({
        metadata: { total_pages: 1 },
        journals: [{ id: 'existing', memo: journalMemo('vendor_invoice_email|m'), voucher_file_ids: ['file-1'] }],
      }), { status: 200 });
    }
    return new Response('unexpected', { status: 500 });
  };
  const token = await exchangeApiKey('mf_api_prd_test', fetchImpl);
  assert.equal(token.accessToken, 'jwt-1');
  assert.equal(calls[0].startsWith('POST https://api.biz.moneyforward.com/auth/exchange'), true);
  const client = createAccountingClient({ officeCode: '1234-5678', accessToken: token.accessToken, fetchImpl });
  const found = await client.listByMemo('vendor_invoice_email|m', '2026-07-31');
  assert.deepEqual(found, { journalId: 'existing', voucherAttached: true });
  assert.equal(calls[1].includes('office_code=1234-5678'), true);
  assert.equal(calls[1].includes('start_date=2026-07-31'), true);
  assert.equal(calls.some((call) => call.startsWith('POST https://api-accounting.moneyforward.com/api/v3/journals')), false);
});

test('承認済みで科目IDがあるときだけ仕訳を送り、証憑は仕訳IDに付ける', async () => {
  const bodies: string[] = [];
  const fetchImpl = async (input: string, init?: RequestInit) => {
    if (input.includes('/api/v3/journals?') && (init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify({ metadata: { total_pages: 1 }, journals: [] }), { status: 200 });
    }
    if (input.includes('/api/v3/journals?')) {
      bodies.push(init?.body as string);
      return new Response(JSON.stringify({ journal: { id: 'j-new' } }), { status: 201 });
    }
    if (input.includes('/api/v3/vouchers?')) {
      bodies.push(init?.body as string);
      return new Response(JSON.stringify({ voucher_file_ids: [{ file_name: 'a.pdf', file_id: 'v1' }] }), { status: 201 });
    }
    return new Response('unexpected', { status: 500 });
  };
  const client = createAccountingClient({ officeCode: '1234-5678', accessToken: 'jwt', fetchImpl });
  const item: LedgerItem = {
    key: 'vendor_invoice_email|m',
    channel: '受領請求書',
    status: '確認待ち',
    fingerprint: 'fp',
    approvedFingerprint: 'fp',
    text: '確認',
    mf: draft,
  };
  const poster = createMfPoster({
    client,
    draftOf: () => draft,
    loadVoucher: async () => ({ fileName: 'a.pdf', bytes: new Uint8Array([1, 2, 3]) }),
  });
  const registered = await commitApproved(item, poster);
  assert.equal(registered.status, '登録済み');
  assert.equal(registered.journalId, 'j-new');
  assert.equal(registered.voucherAttached, true);
  assert.equal(JSON.parse(bodies[0]).journal.memo, 'keiri:vendor_invoice_email|m');
  assert.equal(JSON.parse(bodies[1]).journal_id, 'j-new');
  assert.equal(JSON.parse(bodies[1]).voucher_files[0].file_data, Buffer.from([1, 2, 3]).toString('base64'));
});

test('科目IDが無い承認はMFを呼ばない', async () => {
  let posted = false;
  let ledger: LedgerItem[] = [{
    key: 'vendor_invoice_email|m',
    channel: '受領請求書',
    status: '確認待ち',
    fingerprint: 'fp',
    text: '確認',
    slackTs: '1',
  }];
  const result = await runJournalIntake({
    loadMails: async () => [],
    loadDrive: async () => null,
    saveDriveBaseline: async () => undefined,
    readLedger: async () => ledger,
    writeLedger: async (items) => { ledger = items; },
    post: async () => ({ ok: true, ts: '1' }),
    replies: async () => [{ ts: '2', text: '登録してよい' }],
    poster: {
      async find() { return null; },
      async postJournal() { posted = true; return { journalId: 'x' }; },
      async attachVoucher() { posted = true; },
    },
  });
  assert.equal(posted, false);
  assert.equal(result.ledger[0].status, '確認待ち');
  assert.equal(result.notes.some((note) => note.includes('科目IDが無い')), true);
});
