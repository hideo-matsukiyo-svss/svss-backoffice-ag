import assert from 'node:assert';
import { decodeBase64Url, parseGmailMessage } from './gmail.js';

let passed = 0;
function check(label: string, cond: boolean, extra?: unknown) {
  if (!cond) {
    console.error(`✗ ${label}`, extra ?? '');
    throw new assert.AssertionError({ message: label });
  }
  console.log(`✓ ${label}`);
  passed++;
}

const body = [
  'タイトル：',
  '覚書_テスト',
  '',
  '書類の送信者：',
  'SVSS法務担当様（SVSS株式会社）',
  'legal@svss.ltd',
].join('\n');

const parsed = parseGmailMessage({
  id: 'm1',
  internalDate: '1692000000000',
  payload: {
    headers: [
      { name: 'From', value: 'CloudSign <support@cloudsign.jp>' },
      { name: 'Subject', value: '「覚書_テスト」の合意締結が完了しました' },
      { name: 'Date', value: 'Thu, 17 Sep 2026 10:00:00 +0900' },
    ],
    mimeType: 'multipart/mixed',
    parts: [
      {
        mimeType: 'text/plain',
        body: { data: Buffer.from(body, 'utf8').toString('base64url') },
      },
      {
        filename: '覚書_テスト.pdf',
        mimeType: 'application/pdf',
        body: { attachmentId: 'att1' },
      },
    ],
  },
});

check('id', parsed.mail.id === 'm1');
check('sender', parsed.mail.sender.includes('support@cloudsign.jp'));
check('subject', parsed.mail.subject.includes('合意締結が完了しました'));
check('本文', parsed.mail.plaintextBody.includes('覚書_テスト'));
check('添付メタ', parsed.mail.attachments?.[0]?.filename === '覚書_テスト.pdf');
check('pdfRef', parsed.pdfRef?.attachmentId === 'att1');
check('date ISO', parsed.mail.date.startsWith('2026-09-17'));

const withHtml = parseGmailMessage({
  id: 'm2',
  payload: {
    mimeType: 'multipart/alternative',
    parts: [
      { mimeType: 'text/plain', body: { data: Buffer.from('本文', 'utf8').toString('base64url') } },
      { mimeType: 'text/html', body: { data: Buffer.from('<a href="https://example.com/invoice.pdf">請求書</a>', 'utf8').toString('base64url') } },
    ],
  },
});
check('HTMLを本文とは別に残す', withHtml.mail.htmlBody?.includes('invoice.pdf') === true && !withHtml.mail.plaintextBody.includes('invoice.pdf'));

const decoded = decodeBase64Url(Buffer.from('hello', 'utf8').toString('base64url'));
check('base64url', decoded.toString('utf8') === 'hello');

console.log(`\n✅ 全 ${passed} アサーション パス`);
