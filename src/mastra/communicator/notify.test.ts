/**
 * 経理AG Slack通知文面のテスト
 * 実行: npx tsx src/mastra/communicator/notify.test.ts
 */
import assert from 'node:assert';
import { formatContactText, formatReviewText, formatCloseText } from './notify.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const review = formatReviewText({
  today: '2026-09-01',
  month: '2026-08',
  items: [
    {
      worker: { name: '田中 太郎', email: 'tanaka@example.com' },
      reviewReasons: ['PDF添付が無いメールがある'],
    },
  ],
});
check('要確認にチャンネル名が入る', review.includes('#svss_notification_backoffice_test'));
check('要確認に氏名が入る', review.includes('田中 太郎'));
check('要確認に理由が入る', review.includes('PDF添付が無いメールがある'));

const contact = formatContactText({
  today: '2026-09-01',
  month: '2026-08',
  stage: '初回',
  drafts: [
    {
      to: 'suzuki@example.com',
      toName: '鈴木 一郎',
      subject: '【ご確認のお願い】2026年8月分 ご請求書のご送付について',
      body: '...',
      stage: '初回',
    },
  ],
});
check('督促にステージが入る', contact.includes('初回'));
check('督促に宛先が入る', contact.includes('鈴木 一郎'));
check('督促は下書きである旨', contact.includes('メール送信はしていません'));

const close = formatCloseText({
  today: '2026-09-08',
  month: '2026-08',
  pending: [{ worker: { name: '田中 太郎', email: 'tanaka@example.com' } }],
});
check('締めに未提出人数が入る', close.includes('未提出 1名'));
check('締めに氏名が入る', close.includes('田中 太郎'));

console.log(`\n✅ 全 ${passed} アサーション パス`);
