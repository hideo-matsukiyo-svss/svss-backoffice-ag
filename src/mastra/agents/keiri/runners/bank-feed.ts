// バクラク・GMO の未仕訳明細を MF で仕訳にする。これまでと同じ取引は確認なしで登録し、違う取引は
// 1日1回 Slack にまとめて「登録してよい」の付いたものだけ登録する。初回はいまある未仕訳を基準にして通知しない。

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { env } from '../../../shared/env.js';
import { listThreadReplies, postMessage } from '../../../shared/slack/client.js';
import { REVIEW_NOTIFY } from '../config/notify.js';
import { mfId } from '../logic/intake/estimate-accounts.js';
import { exchangeApiKey } from '../logic/intake/mf-client.js';
import {
  applyFeedReplies,
  digestText,
  isOpen,
  resultText,
  type FeedItem,
  type FeedLedger,
} from '../logic/feed/ledger.js';
import { createFeedClient, journalizeRequest, type FeedClient } from '../logic/feed/mf-feed.js';
import { ruleFor, type FeedRule } from '../logic/feed/rules.js';
import { isRoutine, suggest, type ConnectedSub, type FeedTxn, type Proposal, type RoutineRule } from '../logic/feed/suggest.js';

const LEDGER = resolve('.data/bank-feed.json');
const WINDOW_DAYS = 90;
const HISTORY_DAYS = 365;
const KEEP_DAYS = 180;

export type BankFeedRun = {
  notes: string[];
  added: number;
  autoRegistered: number;
  digestPosted: boolean;
  registered: number;
  failed: number;
};

export type BankFeedDeps = {
  today: string;
  hour: number;
  client: () => Promise<FeedClient | undefined>;
  readLedger: () => Promise<FeedLedger>;
  writeLedger: (ledger: FeedLedger) => Promise<void>;
  post: (text: string, threadTs?: string) => Promise<{ ok: boolean; ts?: string }>;
  replies: (threadTs: string) => Promise<{ ts: string; text: string; botId?: string }[]>;
  services: string[];
  digestHour: number;
  backfill: boolean;
  routine?: RoutineRule;
  rules?: FeedRule[];
  /** false のとき返信は読まない（常駐の会話プロセスが読む）。 */
  handleReplies?: boolean;
};

export function addDays(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function itemOf(txn: FeedTxn, sub: ConnectedSub, status: FeedItem['status']): FeedItem {
  return {
    txnId: txn.id,
    date: txn.date,
    content: txn.content,
    side: txn.side,
    value: txn.value,
    source: sub.serviceName.includes('バクラク') ? 'バクラク' : sub.serviceName.includes('GMO') ? 'GMO' : sub.serviceName,
    status,
    subAccountId: sub.id,
  };
}

export async function runBankFeed(deps: BankFeedDeps): Promise<BankFeedRun> {
  const run: BankFeedRun = { notes: [], added: 0, autoRegistered: 0, digestPosted: false, registered: 0, failed: 0 };
  const client = await deps.client();
  if (!client) {
    run.notes.push('MF_API_KEY と MF_OFFICE_CODE があるときだけ動きます');
    return run;
  }

  const subs = (await client.connected()).filter((sub) =>
    deps.services.some((name) => sub.serviceName.includes(name) || sub.name.includes(name)));
  if (subs.length === 0) {
    run.notes.push(`MFの連携サービスに ${deps.services.join('・')} が見つかりません`);
    return run;
  }
  const subById = new Map(subs.map((sub) => [mfId(sub.id), sub]));

  const start = addDays(deps.today, -WINDOW_DAYS);
  const txns = (await client.unjournalized(start, deps.today))
    .filter((txn) => subById.has(mfId(txn.connectedSubAccountId)));
  const openIds = new Set(txns.map((txn) => mfId(txn.id)));

  const ledger = await deps.readLedger();
  let items: FeedItem[] = ledger.items.map((item) =>
    isOpen(item) && item.date >= start && !openIds.has(mfId(item.txnId))
      ? { ...item, status: 'MFで処理済み', approved: false }
      : item);

  const known = new Set(items.map((item) => mfId(item.txnId)));
  const fresh = txns.filter((txn) => !known.has(mfId(txn.id)));
  if (!ledger.baselineDone && !deps.backfill) {
    items.push(...fresh.map((txn) => itemOf(txn, subById.get(mfId(txn.connectedSubAccountId))!, '開始前')));
    run.notes.push(`初回のため、いまある未仕訳 ${fresh.length} 件は基準にしました。次からは新しく入った明細だけ通知します`);
  } else if (fresh.length > 0) {
    let history: Awaited<ReturnType<FeedClient['journals']>> = [];
    try {
      history = await client.journals(addDays(deps.today, -HISTORY_DAYS), deps.today);
    } catch (error) {
      run.notes.push(`過去の仕訳を読めないため、仕訳案は作っていません：${message(error, '理由不明')}`);
    }
    for (const txn of fresh) {
      const sub = subById.get(mfId(txn.connectedSubAccountId))!;
      const rule = ruleFor(deps.rules ?? [], sub.id, txn.side, txn.content);
      const proposal: Proposal | undefined = rule
        ? { counter: rule.counter, votes: 1, total: 1, basis: '今後もの指示' }
        : suggest(txn, sub, history);
      const item: FeedItem = { ...itemOf(txn, sub, proposal ? '確認待ち' : '案なし'), proposal };
      if (proposal && deps.routine && isRoutine(proposal, deps.routine)) {
        try {
          const created = await client.journalize(journalizeRequest(txn.id, proposal.counter, txn.content));
          items.push({ ...item, status: '登録済み', auto: true, journalId: created.journalId });
          run.autoRegistered += 1;
        } catch (error) {
          items.push({ ...item, error: message(error, '理由不明') });
        }
        continue;
      }
      items.push(item);
    }
    run.added = fresh.length;
  }

  let lastDigestDate = ledger.lastDigestDate;
  const byDate = (a: FeedItem, b: FeedItem) => a.date.localeCompare(b.date) || a.source.localeCompare(b.source);
  const pending = items
    .filter((item) => (item.status === '確認待ち' || item.status === '案なし') && !item.digestTs)
    .sort(byDate);
  const autoDone = items
    .filter((item) => item.auto && item.status === '登録済み' && !item.reportedTs)
    .sort(byDate)
    .map((item, index) => ({ ...item, autoNo: index + 1 }));
  if ((pending.length > 0 || autoDone.length > 0) && deps.hour >= deps.digestHour && lastDigestDate !== deps.today) {
    const numbered = pending.map((item, index) => ({ ...item, no: index + 1 }));
    const posted = await deps.post(digestText(numbered, deps.today, autoDone));
    if (posted.ok && posted.ts) {
      const byId = new Map(numbered.map((item) => [item.txnId, item]));
      const reported = new Map(autoDone.map((item) => [item.txnId, item.autoNo]));
      items = items.map((item) => {
        const hit = byId.get(item.txnId);
        if (hit) return { ...item, no: hit.no, digestTs: posted.ts };
        return reported.has(item.txnId) ? { ...item, reportedTs: posted.ts, autoNo: reported.get(item.txnId) } : item;
      });
      lastDigestDate = deps.today;
      run.digestPosted = true;
    } else {
      run.notes.push(posted.ok ? 'Slackがモックのため、まとめを返信に結びつけられません' : 'Slackへのまとめの投稿に失敗しました');
    }
  }

  const digests = deps.handleReplies === false
    ? []
    : [...new Set(items.filter((item) => isOpen(item) && item.digestTs).map((item) => item.digestTs!))];
  for (const digestTs of digests) {
    try {
      const applied = applyFeedReplies(items, digestTs, await deps.replies(digestTs));
      items = applied.items;
      run.notes.push(...applied.notes);
    } catch (error) {
      run.notes.push(message(error, 'Slackの返信を読めません'));
      continue;
    }

    const done: FeedItem[] = [];
    const failed: FeedItem[] = [];
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (item.digestTs !== digestTs || !item.approved || item.status !== '確認待ち' || !item.proposal) continue;
      if (!openIds.has(mfId(item.txnId))) {
        items[index] = { ...item, status: 'MFで処理済み', approved: false };
        continue;
      }
      try {
        const created = await client.journalize(journalizeRequest(item.txnId, item.proposal.counter, item.content));
        items[index] = { ...item, status: '登録済み', approved: false, journalId: created.journalId };
        done.push(items[index]);
      } catch (error) {
        items[index] = { ...item, status: '登録失敗', approved: false, error: message(error, '理由不明') };
        failed.push(items[index]);
      }
    }
    run.registered += done.length;
    run.failed += failed.length;
    const text = resultText(done, failed);
    if (text) await deps.post(text, digestTs);
  }

  const oldest = addDays(deps.today, -KEEP_DAYS);
  items = items.filter((item) => isOpen(item) || item.date >= oldest);
  await deps.writeLedger({ baselineDone: true, lastDigestDate, items });
  return run;
}

export async function readLedgerFile(): Promise<FeedLedger> {
  try {
    return JSON.parse(await readFile(LEDGER, 'utf8')) as FeedLedger;
  } catch {
    return { baselineDone: false, items: [] };
  }
}

export async function writeLedgerFile(ledger: FeedLedger): Promise<void> {
  await mkdir(dirname(LEDGER), { recursive: true });
  await writeFile(LEDGER, JSON.stringify(ledger, null, 2) + '\n', { mode: 0o600 });
}

function tokyoNow(): { today: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { today: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

export function defaultBankFeedDeps(): BankFeedDeps {
  const now = tokyoNow();
  return {
    today: env('RUN_DATE') ?? now.today,
    hour: now.hour,
    async client() {
      const apiKey = env('MF_API_KEY');
      const officeCode = env('MF_OFFICE_CODE');
      if (!apiKey || !officeCode) return undefined;
      const token = await exchangeApiKey(apiKey);
      return createFeedClient({ officeCode, accessToken: token.accessToken });
    },
    readLedger: readLedgerFile,
    writeLedger: writeLedgerFile,
    async post(text, threadTs) {
      const result = await postMessage({ channel: REVIEW_NOTIFY.slackChannelId, text, threadTs });
      return { ok: result.ok, ts: result.ts };
    },
    async replies(threadTs) {
      const rows = await listThreadReplies({ channel: REVIEW_NOTIFY.slackChannelId, threadTs });
      return rows.map((row) => ({ ts: row.ts, text: row.text, botId: row.botId }));
    },
    services: (env('BANK_FEED_SERVICES') ?? 'バクラク,GMO').split(',').map((name) => name.trim()).filter(Boolean),
    digestHour: Number(env('BANK_FEED_DIGEST_HOUR') ?? '9'),
    backfill: env('BANK_FEED_BACKFILL') === '1',
    handleReplies: env('KEIRI_TALK') !== '1',
    routine: env('BANK_FEED_AUTO') === '0'
      ? undefined
      : {
          minCount: Number(env('BANK_FEED_AUTO_MIN_COUNT') ?? '2'),
          minRatio: Number(env('BANK_FEED_AUTO_MIN_RATIO') ?? '0.9'),
        },
  };
}
