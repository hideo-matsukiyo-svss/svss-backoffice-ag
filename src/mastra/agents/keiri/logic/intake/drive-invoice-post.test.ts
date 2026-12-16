import assert from 'node:assert/strict';
import test from 'node:test';
import { AttachmentRejected, choiceRequest, originalHash, registerDriveInvoice, type Choice, type Journal, type Posting, type State } from './drive-invoice-post.js';

function setup() {
  const pdf = { name: 'fixture.pdf', bytes: Buffer.from('%PDF-1.7 fixture') };
  const debit = { accountId: 'account-test', taxId: 'tax-test', amount: 11000, invoiceKind: 'INVOICE_KIND_QUALIFIED' as const };
  const choice: Choice = { officeCode: '0000-0000', folderId: 'folder', fileId: 'file', sha256: originalHash(pdf),
    draft: { transactionDate: '2027-01-31', remark: 'fixture invoice', debit, credit: { ...debit, accountId: 'payable' } } };
  let state: State | undefined;
  const journals: Journal[] = [];
  let writes = 0; let attaches = 0;
  const deps: Posting = {
    async loadOriginal() { return pdf; },
    async list() { return journals; },
    async get(id) { return journals.find(j => j.id === id)!; },
    async post(body) {
      writes++;
      const j = body.journal;
      journals.push({ id: 'j1', date: j.transaction_date, memo: j.memo, branches: j.branches, voucherIds: [] });
      return { journalId: 'j1' };
    },
    async attach(id, name, bytes) {
      attaches++;
      assert.equal(id, 'j1'); assert.equal(name, pdf.name); assert.deepEqual(bytes, pdf.bytes);
      journals[0].voucherIds.push('v1');
    },
    async loadState() { return state; },
    async saveState(s) { state = s; },
  };
  const approved = choiceRequest(choice).approval;
  return { pdf, choice, deps, journals, run: () => registerDriveInvoice(choice, approved, deps), count: () => [writes, attaches], approved };
}

test('approved original is posted, attached byte-for-byte, read back and not reposted', async () => {
  const x = setup();
  assert.equal((await x.run()).voucherId, 'v1');
  assert.equal((await x.run()).phase, 'complete');
  assert.deepEqual(x.count(), [1, 1]);
});
test('changed draft, changed PDF or same-amount manual entry prevent writes', async () => {
  const x = setup();
  await assert.rejects(registerDriveInvoice({ ...x.choice, draft: { ...x.choice.draft, remark: 'different' } }, x.approved, x.deps), /承認/);
  x.deps.loadOriginal = async () => ({ ...x.pdf, bytes: Buffer.from('%PDF-1.7 changed') });
  await assert.rejects(x.run(), /変わりました/);
  x.deps.loadOriginal = async () => x.pdf;
  const j = choiceRequest(x.choice).body.journal;
  x.journals.push({ id: 'already-manual', date: j.transaction_date, branches: j.branches, voucherIds: [] });
  await assert.rejects(x.run(), /同額仕訳/);
  assert.deepEqual(x.count(), [0, 0]);
});
test('a definite attachment rejection can retry the original PDF on only the existing journal', async () => {
  const x = setup(); const attach = x.deps.attach;
  x.deps.attach = async () => { throw new AttachmentRejected('rejected'); };
  await assert.rejects(x.run(), /rejected/);
  x.deps.attach = attach;
  assert.equal((await x.run()).journalId, 'j1');
  assert.deepEqual(x.count(), [1, 1]);
});
test('unknown attachment outcome or missing readback does not duplicate an attachment', async () => {
  const x = setup();
  x.deps.attach = async () => {};
  await assert.rejects(x.run(), /読み戻し/);
  await assert.rejects(x.run(), /前回のPDF添付結果が不明/);
  assert.deepEqual(x.count(), [1, 0]);
});
test('unknown create outcome is not posted twice; only a matching readback can resume it', async () => {
  const x = setup();
  const post = x.deps.post;
  x.deps.post = async () => { throw new Error('timeout'); };
  await assert.rejects(x.run(), /timeout/);
  await assert.rejects(x.run(), /前回の仕訳登録結果が不明/);
  await post(choiceRequest(x.choice).body);
  assert.equal((await x.run()).phase, 'complete');
  assert.deepEqual(x.count(), [1, 1]);
});
