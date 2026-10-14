import assert from 'node:assert/strict';
import test from 'node:test';
import { driveChanges, diffDriveFiles } from './drive-diff.js';
import { fetchInvoicePdf } from './fetch-pdf.js';
import { planMailFile } from './mail-file.js';
import { planIntake } from './plan.js';
import { invoiceUrls, isBlockedAddress, urlsFromMail } from './public-url.js';
import {
  applyReply,
  commitApproved,
  contentFingerprint,
  latestReply,
  mergeNotice,
  parseReply,
  planRegistration,
  type ConfirmContent,
  type JournalPoster,
  type LedgerItem,
} from './confirm.js';
import { runJournalIntake } from '../../runners/journal-intake.js';

const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
const content: ConfirmContent = {
  transactionDate: '2026-09-01',
  debitAccount: '通信費',
  debitTax: '課税仕入10%',
  debitAmount: 1100,
  creditAccount: '未払金',
  creditTax: '対象外',
  creditAmount: 1100,
  fileSha256: 'abc',
};

test('請求書らしいHTTPSだけを残し、社内アドレスは捨てる', () => {
  const urls = urlsFromMail(
    '請求書 https://files.example.com/invoices/1.pdf と https://news.example.com/logo.png',
    '<a href="https://bill.example.com/download/2">開く</a>',
  );
  assert.deepEqual(invoiceUrls(urls), [
    'https://files.example.com/invoices/1.pdf',
    'https://bill.example.com/download/2',
  ]);
  assert.equal(isBlockedAddress('10.1.2.3'), true);
  assert.equal(isBlockedAddress('127.0.0.1'), true);
  assert.equal(isBlockedAddress('8.8.8.8'), false);
  assert.equal(invoiceUrls(['https://10.0.0.5/invoice.pdf', 'http://files.example.com/a.pdf']).length, 0);
});

test('添付が1つのときだけそのPDFを使い、無いメールは見送る', () => {
  assert.equal(planMailFile({ id: 'm', plaintextBody: '', attachments: [{ filename: 'a.pdf', mimeType: 'application/pdf' }] }).kind, 'attachment');
  assert.equal(planMailFile({ id: 'm', plaintextBody: 'よろしくお願いします' }).kind, 'skip');
  assert.equal(planMailFile({
    id: 'm',
    plaintextBody: '',
    attachments: [
      { filename: 'a.pdf', mimeType: 'application/pdf' },
      { filename: 'b.pdf', mimeType: 'application/pdf' },
    ],
  }).kind, 'ask');
  const linked = planMailFile({ id: 'm', plaintextBody: 'https://files.example.com/invoice.pdf' });
  assert.equal(linked.kind, 'fetch_url');
});

test('PDFのバイトが返るURLだけファイルにし、HTMLと社内転送は候補にしない', async () => {
  const lookup = async () => ['93.184.216.34'];
  const pdfResponse = () => new Response(pdf, { status: 200, headers: { 'content-type': 'application/pdf' } });
  const got = await fetchInvoicePdf('https://files.example.com/invoice.pdf', { lookup, fetch: async () => pdfResponse() });
  assert.equal(got.kind, 'pdf');
  const html = await fetchInvoicePdf('https://files.example.com/invoice.pdf', {
    lookup,
    fetch: async () => new Response('<html>download</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  });
  assert.equal(html.kind, 'link_only');
  const local = await fetchInvoicePdf('https://files.example.com/invoice.pdf', {
    lookup,
    fetch: async () => new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret.pdf' } }),
  });
  assert.equal(local.kind, 'link_only');
  let called = false;
  const blocked = await fetchInvoicePdf('https://127.0.0.1/invoice.pdf', {
    lookup,
    fetch: async () => {
      called = true;
      return pdfResponse();
    },
  });
  assert.equal(blocked.kind, 'link_only');
  assert.equal(called, false);
});

test('立替は初回を基準にし、その後は新規と更新だけ', () => {
  const current = [{ fileId: 'a', fileName: 'a.pdf', sha256: '1' }];
  assert.deepEqual(driveChanges({ hasBaseline: false, previous: [], current }).changes, []);
  assert.deepEqual(diffDriveFiles(current, current), []);
  assert.equal(diffDriveFiles(current, [...current, { fileId: 'b', fileName: 'b.pdf', sha256: '2' }])[0].change, 'added');
  assert.equal(diffDriveFiles(current, [{ fileId: 'a', fileName: 'a.pdf', sha256: '9' }])[0].change, 'updated');
});

test('金額が無いPDFは質問、HTMLのURLはリンク通知、揃った候補だけ確認依頼', async () => {
  const notices = await planIntake({
    mails: [
      { id: 'pdf', plaintextBody: '', attachments: [{ filename: 'a.pdf', mimeType: 'application/pdf' }], pdfContent: pdf },
      { id: 'page', plaintextBody: 'https://bill.example.com/download/9' },
    ],
    driveChanges: [{ fileId: 'd1', fileName: 'taxi.pdf', sha256: 'ee', change: 'added' }],
    fetchPdf: async () => ({ kind: 'link_only', reason: 'PDFが返ってきません' }),
  });
  assert.deepEqual(notices.map((notice) => notice.status), ['質問中', 'リンクのみ', '質問中']);
  assert.equal(notices[1].text.includes('仕訳候補は作っていません'), true);
  const readyKey = 'vendor_invoice_email|pdf';
  const ready = await planIntake({
    mails: [{ id: 'pdf', plaintextBody: '', attachments: [{ filename: 'a.pdf', mimeType: 'application/pdf' }], pdfContent: pdf }],
    driveChanges: [],
    ready: { [readyKey]: { ...content, fileSha256: notices[0].fingerprint.split('|')[1] } },
  });
  assert.equal(ready[0].status, '確認待ち');
  assert.equal(ready[0].text.includes('証憑として付けます'), true);
  assert.equal(ready[0].text.includes('見ただけでは登録しません'), true);
});

test('定型の返信だけが登録でき、内容が変わると承認は消える', () => {
  assert.equal(parseReply('見た'), '対象外');
  assert.equal(parseReply('登録してよい\nありがとう'), '登録してよい');
  const item: LedgerItem = {
    key: 'vendor_invoice_email|m',
    channel: '受領請求書',
    status: '確認待ち',
    fingerprint: contentFingerprint(content),
    text: '確認',
    slackTs: '1',
  };
  const approved = applyReply(item, latestReply([{ ts: '0.5', text: '登録してよい' }, { ts: '2', text: '登録してよい', botId: 'B' }, { ts: '1.5', text: '登録してよい' }], '1'));
  assert.equal(approved.approvedFingerprint, item.fingerprint);
  assert.equal(planRegistration(approved).type, '仕訳を登録');
  const changed = { ...approved, fingerprint: 'other', approvedFingerprint: undefined, journalId: undefined };
  assert.equal(planRegistration(changed).type, '止める');
  assert.equal(applyReply(item, '保留').status, '保留');
  const skipped: LedgerItem = { ...item, status: '見送り' };
  assert.equal(mergeNotice([skipped], {
    key: item.key,
    channel: item.channel,
    status: '確認待ち',
    fingerprint: 'next',
    text: '再度',
  }).post, false);
  assert.equal(planRegistration({ ...skipped, approvedFingerprint: skipped.fingerprint }).type, 'スキップ');
  assert.equal(applyReply({ ...item, status: '質問中' }, '登録してよい').approvedFingerprint, undefined);
  const merged = mergeNotice([approved], { key: item.key, channel: item.channel, fingerprint: 'next', text: '再度', status: '確認待ち' });
  assert.equal(merged.post, true);
  assert.equal(merged.items[0].approvedFingerprint, undefined);
  const again = merged.items[0];
  assert.equal(mergeNotice(merged.items, {
    key: again.key,
    channel: again.channel,
    status: '確認待ち',
    fingerprint: again.fingerprint,
    text: again.text,
  }).post, false);
});

test('本登録は承認後だけ。証憑が失敗したら仕訳を作り直さない', async () => {
  const posted: string[] = [];
  const attached: string[] = [];
  const poster: JournalPoster = {
    async find() { return null; },
    async postJournal(item) {
      posted.push(item.key);
      return { journalId: 'j1' };
    },
    async attachVoucher(journalId) {
      attached.push(journalId);
      throw new Error('attach failed');
    },
  };
  const item: LedgerItem = {
    key: 'vendor_invoice_email|m',
    channel: '受領請求書',
    status: '確認待ち',
    fingerprint: 'fp',
    approvedFingerprint: 'fp',
    text: '確認',
  };
  const failed = await commitApproved(item, poster);
  assert.deepEqual(posted, ['vendor_invoice_email|m']);
  assert.equal(failed.status, '照合できない');
  assert.equal(failed.journalId, 'j1');
  const retryPoster: JournalPoster = {
    async find() { return { journalId: 'j1', voucherAttached: false }; },
    async postJournal() { throw new Error('should not post'); },
    async attachVoucher(journalId) { attached.push(`ok:${journalId}`); },
  };
  const done = await commitApproved(failed, retryPoster);
  assert.equal(done.status, '登録済み');
  assert.equal(done.voucherAttached, true);
  assert.deepEqual(attached.filter((id) => id.startsWith('ok:')), ['ok:j1']);
  const unapproved = await commitApproved({ ...item, approvedFingerprint: undefined }, poster);
  assert.equal(unapproved.journalId, undefined);
});

test('取込は同じファイルを二度出さず、質問中の「登録してよい」ではMFを呼ばない', async () => {
  const mail = {
    id: 'm1',
    plaintextBody: '',
    attachments: [{ filename: 'a.pdf', mimeType: 'application/pdf' }],
    pdfContent: pdf,
  };
  let ledger: LedgerItem[] = [];
  const posts: string[] = [];
  const deps = {
    loadMails: async () => [mail],
    loadDrive: async () => null,
    saveDriveBaseline: async () => undefined,
    readLedger: async () => ledger,
    writeLedger: async (items: LedgerItem[]) => { ledger = items; },
    post: async (text: string) => {
      posts.push(text);
      return { ok: true, ts: '10' };
    },
    replies: async () => [{ ts: '11', text: '登録してよい' }],
  };
  const first = await runJournalIntake(deps);
  assert.equal(first.posted, 1);
  assert.equal(first.ledger[0].status, '質問中');
  const second = await runJournalIntake(deps);
  assert.equal(second.posted, 0);
  assert.equal(posts.length, 1);
  assert.equal(second.notes.some((note) => note.includes('MF')), false);
});
