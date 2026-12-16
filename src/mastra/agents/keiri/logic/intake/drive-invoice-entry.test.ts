
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main } from '../../runners/drive-vendor-invoice.js';
import { choiceRequest, originalHash, type Choice } from './drive-invoice-post.js';

test('explicit entry point plans read-only and commits the approved Drive PDF through fake APIs', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'drive-invoice-test-'));
  const cwd = process.cwd();
  const old = { ...process.env };
  t.after(async () => {
    process.chdir(cwd);
    for (const key of ['GOOGLE_DRIVE_ACCESS_TOKEN', 'MF_OFFICE_CODE', 'KEIRI_VENDOR_INVOICE_FOLDER_ID', 'MF_API_KEY']) {
      if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
    }
    await rm(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  Object.assign(process.env, { GOOGLE_DRIVE_ACCESS_TOKEN: 'test', MF_OFFICE_CODE: '0000-0000', KEIRI_VENDOR_INVOICE_FOLDER_ID: 'folder', MF_API_KEY: 'test' });
  const pdf = { name: 'test.pdf', bytes: Buffer.from('%PDF-1.7 test') };
  const side = { accountId: 'expense', taxId: 'test-tax', invoiceKind: 'INVOICE_KIND_QUALIFIED' as const, amount: 11000 };
  const choice: Choice = { officeCode: '0000-0000', folderId: 'folder', fileId: 'file', sha256: originalHash(pdf),
    draft: { transactionDate: '2027-01-31', remark: 'test-vendor invoice 001', debit: side, credit: { ...side, accountId: 'payable' } } };
  const { body, approval } = choiceRequest(choice);
  const file = join(dir, 'choice.json');
  await writeFile(file, JSON.stringify(choice));
  let posted = 0; let attached = 0;
  const detail = { ...body.journal, id: 'id1', voucher_file_ids: [] as string[] };
  const output: string[] = [];
  t.mock.method(console, 'log', (value: unknown) => output.push(String(value)));
  t.mock.method(globalThis, 'fetch', async (input: string, options?: RequestInit) => {
    const u = new URL(input);
    if (u.hostname === 'www.googleapis.com' && u.pathname === '/drive/v3/files/file') {
      return u.searchParams.get('alt') === 'media' ? new Response(pdf.bytes) :
        Response.json({ id: 'file', name: pdf.name, mimeType: 'application/pdf', size: String(pdf.bytes.length), parents: ['folder'] });
    }
    if (u.hostname === 'api.biz.moneyforward.com') return Response.json({ access_token: 'test' });
    assert.equal(u.hostname, 'api-accounting.moneyforward.com');
    assert.equal(u.searchParams.get('office_code'), choice.officeCode);
    if (u.pathname === '/api/v3/journals' && options?.method === 'POST') {
      posted++; assert.deepEqual(JSON.parse(String(options.body)), body);
      return Response.json({ journal: { id: 'id1' } }, { status: 201 });
    }
    if (u.pathname === '/api/v3/journals') return Response.json({ journals: [], metadata: { total_pages: 1 } });
    if (u.pathname === '/api/v3/journals/id1') return Response.json({ journal: detail });
    if (u.pathname === '/api/v3/vouchers' && options?.method === 'POST') {
      attached++;
      assert.deepEqual(JSON.parse(String(options.body)), { journal_id: 'id1', voucher_files: [{ file_name: pdf.name, file_data: pdf.bytes.toString('base64') }] });
      detail.voucher_file_ids = ['evidence1'];
      return Response.json({}, { status: 201 });
    }
    throw new Error('Unexpected request');
  });
  await main(['plan', file]);
  assert.equal(JSON.parse(output.at(-1)!).approval, approval);
  assert.deepEqual([posted, attached], [0, 0]);
  await main(['commit', file, approval]);
  assert.equal(JSON.parse(output.at(-1)!).voucherId, 'evidence1');
  await main(['commit', file, approval]);
  assert.deepEqual([posted, attached], [1, 1]);
});
