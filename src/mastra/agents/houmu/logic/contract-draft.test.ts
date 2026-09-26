import assert from 'node:assert';
import { draftOwnTemplate, draftOtherParty, scanOtherPartyConcerns } from './contract-draft.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const own = draftOwnTemplate('商談分析', {
  clientName: '識学',
  period: '2026-10〜2027-09',
  amountYen: 1_500_000,
});
check('自社ひな形に相手方が入る', own.body.includes('識学'));
check('自社はOK前に共有しない', own.okToShare === false);
check('自社は懸念リスト空', own.concerns.length === 0);

const other = draftOtherParty(
  'Do3',
  { clientName: '某社', period: '6ヶ月', amountYen: 800000 },
  '支払は90日以内。自動更新とする。',
);
check('90日は懸念', other.concerns.some((c) => c.includes('90')));
check('反社なしが懸念', scanOtherPartyConcerns('支払30日').some((c) => c.includes('反社')));

console.log(`\n✅ 全 ${passed} アサーション パス`);
