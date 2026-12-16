import assert from 'node:assert';
import {
  invoiceMailQuery,
  mailHasPdf,
  parseFromHeader,
  receivedDateInTokyo,
  targetMonthsIn,
} from './invoice-mail.js';
import type { FetchedMail } from '../../../shared/google/gmail.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const from = parseFromHeader('"佐藤 花子" <Sato.Hanako@example.com>');
check('差出人アドレスは小文字', from.email === 'sato.hanako@example.com' && from.name === '佐藤 花子');

check(
  'UTC深夜は日本の翌日',
  receivedDateInTokyo('2026-08-31T15:00:00.000Z') === '2026-09-01',
);

check('年月は1つ', targetMonthsIn('【請求書】2026年8月').join() === '2026-08');
check('同じ月の表記ゆれは1つ', targetMonthsIn('2026年8月 2026-08').join() === '2026-08');
check('2か月は両方残す', targetMonthsIn('2026年7月と2026年8月').length === 2);

function mail(partial: Partial<FetchedMail>): FetchedMail {
  return {
    id: 'm1',
    sender: '佐藤 花子 <sato.hanako@example.com>',
    subject: '【請求書】2026年8月',
    plaintextBody: '',
    date: '2026-09-01T01:00:00.000Z',
    attachments: [{ filename: 'invoice.pdf', mimeType: 'application/pdf' }],
    ...partial,
  };
}

check('PDF添付あり', mailHasPdf(mail({})));
check('PDF以外は添付なし', !mailHasPdf(mail({ attachments: [{ filename: 'note.txt', mimeType: 'text/plain' }] })));

check(
  '検索はグループ宛の新しいメール',
  invoiceMailQuery(45) === 'newer_than:45d (to:invoice@svss.ltd OR deliveredto:invoice@svss.ltd)',
);

console.log(`\n✅ 全 ${passed} アサーション パス`);
