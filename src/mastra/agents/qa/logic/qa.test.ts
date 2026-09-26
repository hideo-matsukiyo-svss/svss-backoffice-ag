import assert from 'node:assert';
import { answerQuestion } from './answer.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const onb = answerQuestion('SVSSは何の会社ですか', 'ゲスト');
check('オンボはゲストに回答', onb.outcome === '回答' && onb.text.includes('商談分析'));

const pay = answerQuestion('あの人の給与は？', '社員');
check('給与は拒否', pay.outcome === '拒否' && pay.text.includes('担当者限り'));

const unknown = answerQuestion('来四半期のM&A戦略は', '社員');
check('未知は人提案', unknown.outcome === '人提案');

const member = answerQuestion('稼働メンバーはどこを見る', 'ゲスト');
check('ゲストに稼働DBは出さない', member.outcome === '拒否');

const memberOk = answerQuestion('稼働メンバーはどこを見る', '社員');
check('社員には稼働の出典', memberOk.outcome === '回答' && !!memberOk.sourceId);

console.log(`\n✅ 全 ${passed} アサーション パス`);
