import assert from 'node:assert';
import {
  decideSendSchedule,
  usageBased,
  unanswered,
  calculateAmount,
  buildDrafts,
  groupByDirector,
} from './invoice-send.js';
import { MOCK_CONTRACTS, MOCK_HEADCOUNTS } from '../data/contracts.mock.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

check('2026-09-24 は人数確認', decideSendSchedule('2026-09-24').stage === '人数確認');
check('2026-09-28 はリマインド', decideSendSchedule('2026-09-28').stage === 'リマインド');
check('2026-09-29 はエスカレーション', decideSendSchedule('2026-09-29').stage === 'エスカレーション');
check('2026-09-30 は下書き', decideSendSchedule('2026-09-30').stage === '下書き');
check('2026-10-01 は送付確認（対象月は9月）', decideSendSchedule('2026-10-01').stage === '送付確認' && decideSendSchedule('2026-10-01').billingMonth === '2026-09');
check('平日の途中は対象外', decideSendSchedule('2026-09-17').stage === '対象外日');

const usage = usageBased(MOCK_CONTRACTS);
check('従量は2件（定額nulab除外）', usage.length === 2);
check('未回答はCAの1件', unanswered(MOCK_CONTRACTS, MOCK_HEADCOUNTS).map((c) => c.id).join() === 'c-ca');
check('12×30000=360000', calculateAmount(30000, 12) === 360000);

const drafts = buildDrafts(MOCK_CONTRACTS, MOCK_HEADCOUNTS, '2026-09');
check('下書きは回答済み1件だけ', drafts.length === 1 && drafts[0].clientName === '識学');
check('ディレクターグルーピング', groupByDirector(usage).get('住岡　耕平')?.length === 2);

console.log(`\n✅ 全 ${passed} アサーション パス`);
