import assert from 'node:assert';
import { entryFromNotionPage, kbFromNotion } from './kb-store.js';
import { answerQuestion } from '../logic/answer.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const row = entryFromNotionPage({
  id: 'abc',
  properties: {
    Question: { title: [{ plain_text: '有給はどこで申請する？' }] },
    Answer: { rich_text: [{ plain_text: '申請は勤怠システムです。' }] },
    Tags: { rich_text: [{ plain_text: '有給, 申請' }] },
    Roles: { select: { name: '正社員' } },
  },
});
check('Notionの列を読む', row?.body === '申請は勤怠システムです。' && row.minRole === '社員');

const kb = kbFromNotion(row ? [row] : [], []);
const hit = answerQuestion('有給はどこで申請する？', '社員', kb);
check('同じ質問はNotionの回答', hit.outcome === '回答' && hit.text.includes('勤怠'));
const guest = answerQuestion('有給はどこで申請する？', 'ゲスト', kb);
check('ゲストには出さない', guest.outcome === '拒否');
const other = answerQuestion('来期の方針は', '社員', kb);
check('無い質問は人提案', other.outcome === '人提案');

console.log(`\n✅ 全 ${passed} アサーション パス`);
