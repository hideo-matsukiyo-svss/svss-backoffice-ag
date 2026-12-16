// 受領請求書の確認枠（手順書§3）。日本時間で第1営業日12:00・16:00、第2営業日9:00。対象は前月計上分。
// 第1営業日18:00の社内未着報告（§2）は別枠。ここでは見分けて返すだけで処理しない。

import { businessDaysInMonth } from '../../../../shared/businessDays.js';
import { companyHolidays } from './calendar.js';

export type SlotName = '第1営業日12:00' | '第1営業日16:00' | '第2営業日9:00';
export const INTERNAL_REPORT_SLOT = '第1営業日18:00';

export type SlotDecision =
  | { kind: 'run'; slot: SlotName; date: string; accrualMonth: string; slotKey: string }
  | { kind: 'internal-report'; date: string; accrualMonth: string }
  | { kind: 'none'; reason: string }
  | { kind: 'hold'; reason: string };

// 起動が数分ずれても同じ枠とみなす幅
const WINDOW_MINUTES = 60;

const SLOTS: { nth: number; minutes: number; slot: SlotName | typeof INTERNAL_REPORT_SLOT }[] = [
  { nth: 1, minutes: 12 * 60, slot: '第1営業日12:00' },
  { nth: 1, minutes: 16 * 60, slot: '第1営業日16:00' },
  { nth: 1, minutes: 18 * 60, slot: INTERNAL_REPORT_SLOT },
  { nth: 2, minutes: 9 * 60, slot: '第2営業日9:00' },
];

/** "YYYY-MM-DD" の前月を "YYYY-MM" で返す */
export function previousMonth(date: string): string {
  const [y, m] = date.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** @param jst 日本時間 "YYYY-MM-DD HH:mm" */
export function decideSlot(
  jst: string,
  calendar?: Record<number, string[]>,
): SlotDecision {
  const m = jst.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!m) return { kind: 'hold', reason: `日時を読めない: ${jst}` };
  const [, ys, ms, ds, hs, mins] = m;
  const date = `${ys}-${ms}-${ds}`;
  const holidays = companyHolidays(Number(ys), calendar);
  if (!holidays) return { kind: 'hold', reason: `${ys}年の会社の休日が未確定のため保留` };

  const nth = businessDaysInMonth(Number(ys), Number(ms) - 1, holidays).indexOf(date) + 1;
  if (nth === 0) return { kind: 'none', reason: '営業日ではない' };

  const minutes = Number(hs) * 60 + Number(mins);
  const hit = SLOTS.find((s) => s.nth === nth && minutes >= s.minutes && minutes < s.minutes + WINDOW_MINUTES);
  if (!hit) return { kind: 'none', reason: `第${nth}営業日の確認枠ではない` };

  const accrualMonth = previousMonth(date);
  if (hit.slot === INTERNAL_REPORT_SLOT) return { kind: 'internal-report', date, accrualMonth };
  return { kind: 'run', slot: hit.slot, date, accrualMonth, slotKey: `${accrualMonth}:${hit.slot}` };
}
