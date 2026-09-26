import { google } from 'googleapis';
import { SHEETS_SCOPES, googleAuth } from './auth.js';
import { env } from '../env.js';

export type SheetPartnerRow = {
  pNo: string;
  name: string;
  aliases?: string;
  domains?: string;
  deptCondition?: string;
  target?: string;
};

type ColIndex = {
  pNo: number;
  name: number;
  aliases: number;
  domains: number;
  deptCondition: number;
  target: number;
};

function normHeader(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

function cell(row: string[], i: number): string {
  if (i < 0) return '';
  return String(row[i] ?? '').trim();
}

/** 1行目がヘッダなら列を対応づける。わからなければ位置決め（A=P番号…）。 */
export function indexPartnerHeaders(header: string[]): ColIndex | null {
  const map = new Map(header.map((h, i) => [normHeader(h), i]));
  const pNo =
    map.get('p番号') ?? map.get('pno') ?? map.get('p##') ?? map.get('no');
  const name =
    map.get('名称') ?? map.get('正式名称') ?? map.get('name') ?? map.get('取引先');
  if (pNo == null || name == null) return null;
  return {
    pNo,
    name,
    aliases: map.get('別名') ?? map.get('aliases') ?? -1,
    domains: map.get('ドメイン') ?? map.get('domains') ?? -1,
    deptCondition:
      map.get('部署条件') ?? map.get('部署') ?? map.get('deptcondition') ?? -1,
    target: map.get('対象') ?? map.get('target') ?? -1,
  };
}

export function parsePartnerSheet(rows: string[][]): SheetPartnerRow[] {
  if (rows.length === 0) return [];
  const header = rows[0].map((c) => String(c ?? '').trim());
  const indexed = indexPartnerHeaders(header);
  const data = indexed ? rows.slice(1) : rows;
  const col: ColIndex = indexed ?? {
    pNo: 0,
    name: 1,
    aliases: 2,
    domains: 3,
    deptCondition: 4,
    target: 5,
  };
  const out: SheetPartnerRow[] = [];
  for (const row of data) {
    const pNo = cell(row, col.pNo);
    const name = cell(row, col.name);
    if (!pNo || !name) continue;
    out.push({
      pNo,
      name,
      aliases: cell(row, col.aliases) || undefined,
      domains: cell(row, col.domains) || undefined,
      deptCondition: cell(row, col.deptCondition) || undefined,
      target: cell(row, col.target) || undefined,
    });
  }
  return out;
}

export async function loadPartnerRows(
  spreadsheetId: string,
  range?: string,
): Promise<SheetPartnerRow[]> {
  const auth = googleAuth(SHEETS_SCOPES);
  const sheets = google.sheets({ version: 'v4', auth });
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: range || env('GOOGLE_PARTNERS_SHEET_RANGE') || 'Sheet1!A:F',
  });
  const values = (res.data.values ?? []) as string[][];
  return parsePartnerSheet(values);
}
