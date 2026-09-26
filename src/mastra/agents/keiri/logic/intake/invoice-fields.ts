// 請求書の文字から、日付・金額・摘要・適格番号の有無を取る。無い項目は埋めない。

export type QualifiedMark = 'あり' | 'なし' | '不明';

export type InvoiceReading = {
  date?: string;
  amount?: number;
  description?: string;
  qualified: QualifiedMark;
  qualifiedNumber?: string;
};

const MONTH = String.raw`(?:0[1-9]|1[0-2]|[1-9])`;
const DAY = String.raw`(?:0[1-9]|[12]\d|3[01]|[1-9])`;
const DATE_TOKEN = String.raw`(?:20\d{2}年${MONTH}月${DAY}日|20\d{2}[\/\-.]${MONTH}[\/\-.]${DAY}|令和(?:元|\d+)年${MONTH}月${DAY}日)`;
const YEN = String.raw`(?:¥|￥)?([0-9]{1,3}(?:,[0-9]{3})+|[1-9][0-9]*)`;

function toIso(year: number, month: number, day: number): string | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return undefined;
  return iso;
}

function parseDateToken(token: string): string | undefined {
  const reiwa = token.match(/^令和(?:(元)|(\d+))年(\d{1,2})月(\d{1,2})日$/);
  if (reiwa) {
    const era = reiwa[1] ? 1 : Number(reiwa[2]);
    return toIso(2018 + era, Number(reiwa[3]), Number(reiwa[4]));
  }
  const jp = token.match(/^(20\d{2})年(\d{1,2})月(\d{1,2})日$/);
  if (jp) return toIso(Number(jp[1]), Number(jp[2]), Number(jp[3]));
  const slash = token.match(/^(20\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
  if (slash) return toIso(Number(slash[1]), Number(slash[2]), Number(slash[3]));
  return undefined;
}

function flatten(text: string): string {
  return text
    .replace(/\u3000/g, ' ')
    .replace(/([ぁ-んァ-ヶー一-龥])\s+(?=[ぁ-んァ-ヶー一-龥])/g, '$1')
    .replace(/\s+/g, '');
}

function readDate(flat: string): string | undefined {
  const labeled = flat.match(new RegExp(`(?:ご請求日|請求日|発行日|取引日|納品日)[:：]?(${DATE_TOKEN})`));
  if (labeled) {
    const iso = parseDateToken(labeled[1]);
    if (iso) return iso;
  }
  const withoutDue = flat.replace(new RegExp(`(?:お支払期限|支払期限|振込期限|振込期日)[:：]?(?:${DATE_TOKEN})`, 'g'), '');
  const any = withoutDue.match(new RegExp(DATE_TOKEN));
  return any ? parseDateToken(any[0]) : undefined;
}

function yenOf(raw: string): number | undefined {
  const amount = Number(raw.replaceAll(',', ''));
  if (!Number.isInteger(amount) || amount <= 0 || amount >= 1_000_000_000) return undefined;
  return amount;
}

function readAmount(flat: string): number | undefined {
  const labels = ['ご請求金額', '御請求金額', '請求金額', '税込合計', '税込金額', '合計金額', 'ご請求額', '御請求額'];
  for (const label of labels) {
    const match = flat.match(new RegExp(`${label}[:：]?${YEN}円?`));
    const amount = match ? yenOf(match[1]) : undefined;
    if (amount) return amount;
  }
  const total = flat.match(new RegExp(`(?<!小)合計[:：]?${YEN}円`));
  return total ? yenOf(total[1]) : undefined;
}

function readDescription(text: string): string | undefined {
  const spaced = text
    .replace(/\u3000/g, ' ')
    .replace(/([ぁ-んァ-ヶー一-龥])[ \t]+(?=[ぁ-んァ-ヶー一-龥])/g, '$1');
  const match = spaced.match(/(?:摘要|但し|件名)\s*[:：]?\s*([^\n]{1,80})/);
  if (!match) return undefined;
  const value = match[1].split(/(?:数量|単価|金額|備考|小計|消費税)/)[0].replace(/\s+/g, ' ').trim();
  if (!value || /^[\d,¥￥円.\-/\s]+$/.test(value)) return undefined;
  return value.slice(0, 80);
}

function readQualified(flat: string, hasText: boolean): Pick<InvoiceReading, 'qualified' | 'qualifiedNumber'> {
  if (!hasText) return { qualified: '不明' };
  const match = flat.match(/(?<![A-Z0-9])T\d{13}(?!\d)/);
  if (!match) return { qualified: 'なし' };
  return { qualified: 'あり', qualifiedNumber: match[0] };
}

/** 文字が空のときは全項目を未読にする。適格番号が無いことと、読めないことを分ける。 */
export function readInvoiceFields(text: string): InvoiceReading {
  const source = text.trim();
  if (!source) return { qualified: '不明' };
  const flat = flatten(source);
  return {
    date: readDate(flat),
    amount: readAmount(flat),
    description: readDescription(source),
    ...readQualified(flat, true),
  };
}
