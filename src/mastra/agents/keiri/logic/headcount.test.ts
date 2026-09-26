import assert from 'node:assert';
import { MOCK_CONTRACTS, MOCK_HEADCOUNTS } from '../data/contracts.mock.js';
import { buildDrafts, unanswered } from './invoice-send.js';
import {
  assertUsageContract,
  headcountKey,
  mergeHeadcounts,
  parseQuantity,
  upsertHeadcount,
  type HeadcountAnswer,
} from './headcount.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

check('キーは月と契約', headcountKey('2026-09', 'c-ca') === '2026-09_c-ca_headcount');
check('人数0は受け付ける', parseQuantity('0') === 0);
check('空白は削る', parseQuantity(' 8 ') === 8);

let rejected = false;
try {
  parseQuantity('-1');
} catch {
  rejected = true;
}
check('負の人数は拒否', rejected);

const usage = assertUsageContract(MOCK_CONTRACTS, 'c-ca');
check('従量契約を受け付ける', usage.clientName === 'サイバーエージェント');

let fixed = false;
try {
  assertUsageContract(MOCK_CONTRACTS, 'c-nulab');
} catch {
  fixed = true;
}
check('定額には人数を付けない', fixed);

const first: HeadcountAnswer = {
  billingMonth: '2026-09',
  contractId: 'c-ca',
  quantity: 8,
  by: '住岡',
  recordedAt: '2026-09-29T00:00:00.000Z',
};
const added = upsertHeadcount([], first);
check('新規回答は追加', added.changed && added.answers.length === 1);
const same = upsertHeadcount(added.answers, first);
check('同じ人数は変えない', !same.changed);
const corrected = upsertHeadcount(added.answers, { ...first, quantity: 9 });
check('訂正は置き換える', corrected.changed && corrected.answers[0].quantity === 9);

const merged = mergeHeadcounts(MOCK_HEADCOUNTS, corrected.answers, '2026-09');
check('回答がモックを上書き', merged['c-ca'] === 9 && merged['c-shikigaku'] === 12);
check('回答後は未回答が消える', unanswered(MOCK_CONTRACTS, merged).length === 0);
const drafts = buildDrafts(MOCK_CONTRACTS, merged, '2026-09');
check('下書きにCAが加わる', drafts.some((draft) => draft.contractId === 'c-ca' && draft.quantity === 9));

console.log(`\n✅ 全 ${passed} アサーション パス`);
