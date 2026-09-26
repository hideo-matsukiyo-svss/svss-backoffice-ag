import assert from 'node:assert';
import { judgeJournal } from './journal.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const base = {
  id: 'j1',
  title: 'Slack月額',
  amount: 12000,
  materialsOk: true,
  contradiction: false,
  closedMonth: false,
  isNewDeal: false,
};

check('材料十分は自律登録', judgeJournal(base).action === '自律登録');
check('不足は質問', judgeJournal({ ...base, materialsOk: false }).action === '質問');
check('矛盾は質問', judgeJournal({ ...base, contradiction: true }).action === '質問');
check('締め済み月は事前承認', judgeJournal({ ...base, closedMonth: true }).action === '締め承認待ち');
check('10万以上の新規は登録後要確認', judgeJournal({ ...base, isNewDeal: true, amount: 150000 }).postReview === true);
check('10万未満の新規は事後確認なし', judgeJournal({ ...base, isNewDeal: true, amount: 80000 }).postReview === false);

console.log(`\n✅ 全 ${passed} アサーション パス`);
