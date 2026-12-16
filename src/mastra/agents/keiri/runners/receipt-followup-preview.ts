// Read-only CLI: normalized inputs from Notion/Gmail/Drive/MF; emits local JSON to stdout only.
// Never load .env or instantiate an external, writing, or sending client from this runner.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import {
  followupLedgerSchema,
  followupSnapshotSchema,
  runReceiptFollowup,
} from '../logic/receipt/followup-plan.js';

const calendarSchema = z.record(z.string().regex(/^\d{4}$/), z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)))
  .refine((years) => Object.entries(years).every(([year, days]) => days.every((d) => {
    const ms = Date.parse(d + 'T00:00:00Z');
    return d.startsWith(year + '-') && Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d;
  })), 'カレンダーの年・日付が不正');

const usage = '使い方: node --import tsx src/mastra/agents/keiri/runners/receipt-followup-preview.ts --now-jst "YYYY-MM-DD HH:mm" --snapshot FIRST.json --recheck SECOND.json [--ledger LEDGER.json] [--calendar CALENDAR.json]';

export async function main(argv: string[], stdout: (text: string) => void = console.log): Promise<void> {
  if (argv.length === 1 && argv[0] === '--help') { stdout(usage); return; }
  const allowed = new Set(['--now-jst', '--snapshot', '--recheck', '--ledger', '--calendar']);
  const opts = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = argv.slice(i, i + 2);
    if (!allowed.has(flag) || !value || value.startsWith('--') || opts.has(flag)) throw new Error(usage);
    opts.set(flag, value);
  }
  const initial = opts.get('--snapshot');
  const subsequent = opts.get('--recheck');
  const now = opts.get('--now-jst');
  if (!initial || !subsequent || !now || resolve(initial) === resolve(subsequent)) throw new Error(usage);
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as unknown;
  const calendar = opts.has('--calendar') ? calendarSchema.parse(read(opts.get('--calendar')!)) : undefined;
  const ledger = opts.has('--ledger') ? followupLedgerSchema.parse(read(opts.get('--ledger')!)) : {};
  const input = followupSnapshotSchema.parse(read(initial));
  const result = await runReceiptFollowup({
    now,
    input,
    calendar,
    ledger,
    recheck: async () => followupSnapshotSchema.parse(read(subsequent)),
  });
  stdout(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    // zod and OS messages could contain external field values / private local paths.
    console.error(error instanceof Error && error.message === usage ? usage : '入力JSONまたは指定時刻を確認してください。下書きは出力していません。');
    process.exitCode = 1;
  });
}
