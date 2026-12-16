// 受領請求書の確認枠で使う会社カレンダー。
// 手順書§3: 土日・祝休日・12/29〜1/3・会社指定休日を除く。会社の休日を確定できない年は実行を保留する。
// 請求書送付（invoice-send）は従来の COMPANY_HOLIDAYS のまま。ここは足すだけで書き換えない。

import { COMPANY_HOLIDAYS } from '../../../../shared/holidays.js';

/**
 * 会社指定休日まで確認できた年だけを載せる（祝休日＋会社指定休日）。
 * 載っていない年は「確定できない」として扱い、確認枠を動かさない。
 */
export const CONFIRMED_CALENDAR: Record<number, string[]> = {
  2026: COMPANY_HOLIDAYS.filter((d) => d.startsWith('2026-')),
};

/** 12/29〜1/3 のうち、その年に入る日（1/1〜1/3 と 12/29〜12/31） */
function yearEndDays(year: number): string[] {
  return ['01-01', '01-02', '01-03', '12-29', '12-30', '12-31'].map((md) => `${year}-${md}`);
}

/** その年の休日。確定できない年は null。 */
export function companyHolidays(
  year: number,
  calendar: Record<number, string[]> = CONFIRMED_CALENDAR,
): Set<string> | null {
  const days = calendar[year];
  if (!days) return null;
  return new Set([...days, ...yearEndDays(year)]);
}
