import assert from 'node:assert';
import { phraseAnswer } from './phrase.js';
import type { QaResult } from './answer.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const answered: QaResult = {
  outcome: '回答',
  question: 'SVSSって何してるの？',
  asker: 'ゲスト',
  text: '本文\n出典: 会社',
  sourceTitle: '会社',
  sourceBody: '商談分析をしている。',
};

const refused: QaResult = {
  outcome: '拒否',
  question: '給与は？',
  asker: '社員',
  text: '担当者限り',
};

let calls = 0;
const fetchImpl: typeof fetch = async () => {
  calls += 1;
  return new Response(JSON.stringify({ content: [{ type: 'text', text: '商談分析をしています。' }] }), { status: 200 });
};

const phrased = await phraseAnswer(answered, { apiKey: 'test', fetchImpl });
check('回答は言い換える', phrased.text === '商談分析をしています。');
check('APIは1回', calls === 1);

const skipped = await phraseAnswer(refused, { apiKey: 'test', fetchImpl });
check('拒否はAPIを呼ばない', skipped.text === '担当者限り' && calls === 1);

const failed = await phraseAnswer(answered, {
  apiKey: 'test',
  fetchImpl: async () => new Response('no', { status: 500 }),
});
check('失敗時は元の文面', failed.text === answered.text);

console.log(`\n✅ 全 ${passed} アサーション パス`);
