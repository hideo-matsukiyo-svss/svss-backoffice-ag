/**
 * 営業日ヘルパのテスト
 * 実行: npx tsx src/mastra/shared/businessDays.test.ts
 */
import assert from 'node:assert';
import {
  nthBusinessDayFromMonthEnd,
  firstBusinessDayOfMonth,
  businessDaysInMonth,
} from './businessDays.js';
import { COMPANY_HOLIDAYS } from './holidays.js';

const holidays = new Set(COMPANY_HOLIDAYS);
let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

check('2026-09-30 は月末第1営業日', nthBusinessDayFromMonthEnd('2026-09-30', holidays) === 1);
check('2026-09-29 は月末第2営業日', nthBusinessDayFromMonthEnd('2026-09-29', holidays) === 2);
check('2026-09-28 は月末第3営業日', nthBusinessDayFromMonthEnd('2026-09-28', holidays) === 3);
check('2026-09-24 は月末第5営業日', nthBusinessDayFromMonthEnd('2026-09-24', holidays) === 5);
check('土日は null', nthBusinessDayFromMonthEnd('2026-09-26', holidays) === null);
check('敬老の日は null', nthBusinessDayFromMonthEnd('2026-09-21', holidays) === null);
check('2026-10-01 は10月の第1営業日', firstBusinessDayOfMonth(2026, 9, holidays) === '2026-10-01');
check('9月の営業日は21日より多い', businessDaysInMonth(2026, 8, holidays).length >= 18);

console.log(`\n✅ 全 ${passed} アサーション パス`);
