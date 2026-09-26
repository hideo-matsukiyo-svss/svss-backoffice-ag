// 営業日の計算（純ロジック・AI不要）。土日と会社休業日を除いて数えます。

/** "YYYY-MM-DD" 形式に整える */
export function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 土日か */
export function isWeekend(d: Date): boolean {
  const g = d.getDay(); // 0=日, 6=土
  return g === 0 || g === 6;
}

/** 営業日か（土日でも祝日でもない） */
export function isBusinessDay(d: Date, holidays: Set<string>): boolean {
  return !isWeekend(d) && !holidays.has(ymd(d));
}

/**
 * その月の「第何営業日か」を返す（today を含めて月初から数える）。
 * today 自身が営業日でなければ todayIsBusinessDay=false。
 */
export function businessDayOfMonth(
  today: string,
  holidays: Set<string>,
): { businessDay: number; todayIsBusinessDay: boolean } {
  const t = new Date(today + 'T00:00:00');
  const year = t.getFullYear();
  const mon = t.getMonth();
  const lastDate = t.getDate();

  let count = 0;
  let todayIsBusinessDay = false;

  for (let day = 1; day <= lastDate; day++) {
    const d = new Date(year, mon, day);
    if (isBusinessDay(d, holidays)) {
      count++;
      if (day === lastDate) todayIsBusinessDay = true;
    }
  }
  return { businessDay: count, todayIsBusinessDay };
}

/** 指定月（monthIndex は 0始まり）の営業日 YYYY-MM-DD を月初から並べる */
export function businessDaysInMonth(
  year: number,
  monthIndex: number,
  holidays: Set<string>,
): string[] {
  const last = new Date(year, monthIndex + 1, 0).getDate();
  const out: string[] = [];
  for (let day = 1; day <= last; day++) {
    const d = new Date(year, monthIndex, day);
    if (isBusinessDay(d, holidays)) out.push(ymd(d));
  }
  return out;
}

/**
 * 月末側から数えた第何営業日か。月末最後の営業日が 1。
 * 今日が営業日でなければ null。
 */
export function nthBusinessDayFromMonthEnd(
  today: string,
  holidays: Set<string>,
): number | null {
  const t = new Date(today + 'T00:00:00');
  const days = businessDaysInMonth(t.getFullYear(), t.getMonth(), holidays);
  const i = days.indexOf(today);
  if (i < 0) return null;
  return days.length - i;
}

export function firstBusinessDayOfMonth(
  year: number,
  monthIndex: number,
  holidays: Set<string>,
): string | null {
  return businessDaysInMonth(year, monthIndex, holidays)[0] ?? null;
}
