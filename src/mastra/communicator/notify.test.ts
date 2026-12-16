/**
 * Communicator 通知のテスト
 * 実行: npx tsx src/mastra/communicator/notify.test.ts
 */
import assert from 'node:assert';
import { notifyPosted } from './notify.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

void (async () => {
  const sent: string[] = [];
  const results = await notifyPosted(
    [
      { text: '送る', post: true },
      { text: '送らない', post: false },
    ],
    async ({ text }) => {
      sent.push(text);
      return { ok: true, note: 'test' } as never;
    },
  );
  check('post=true だけ送る', sent.length === 1 && sent[0] === '送る');
  check('結果は送った分だけ', results.length === 1);

  console.log(`\n✅ 全 ${passed} アサーション パス`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
