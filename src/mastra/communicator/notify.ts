// Communicator の通知。判断は持たない。
// 経理AGが「新規に記録した」要確認・督促下書き・締めサマリだけを Slack へ出す（冪等＝Gold の recorded）。

import { postMessage, type SlackPostResult } from '../shared/slack/client.js';
import { REVIEW_NOTIFY } from '../agents/keiri/config/notify.js';

export type NotifyItem = {
  kind: 'review' | 'contact' | 'close';
  result: SlackPostResult;
};

export type NotifyResult = {
  skipped: boolean;
  reason?: string;
  items: NotifyItem[];
};

type Draft = {
  to: string;
  toName: string;
  subject: string;
  body: string;
  stage: string;
};

type FollowItem = {
  worker: { name: string; email: string };
  reviewReasons?: string[];
};

type TickPayload = {
  schedule: { stage: string; businessDay: number };
  follow: { needsReview: FollowItem[]; pending: FollowItem[] };
  drafts: Draft[];
  writeback: {
    contacts: { name: string; recorded: boolean }[];
    reviews: { name: string; recorded: boolean }[];
    closeRecorded?: boolean;
  };
};

export function formatReviewText(args: {
  today: string;
  month: string;
  items: FollowItem[];
}): string {
  const lines = [
    `🟡 経理AG 要確認（基準日 ${args.today} / 対象月 ${args.month}）`,
    `チャンネル: ${REVIEW_NOTIFY.slackChannelLabel}`,
    `確認: ${REVIEW_NOTIFY.mentions.map((n) => `@${n}`).join(' ')}`,
    '',
  ];
  for (const f of args.items) {
    lines.push(`・${f.worker.name} <${f.worker.email}>`);
    for (const r of f.reviewReasons ?? []) lines.push(`    - ${r}`);
  }
  return lines.join('\n');
}

export function formatContactText(args: {
  today: string;
  month: string;
  stage: string;
  drafts: Draft[];
}): string {
  const lines = [
    `✉️ 経理AG 請求フォロー（${args.stage} / 基準日 ${args.today} / 対象月 ${args.month}）`,
    `※下書きです。メール送信はしていません。`,
    '',
  ];
  for (const d of args.drafts) {
    lines.push(`・${d.toName} <${d.to}>`);
    lines.push(`    件名: ${d.subject}`);
  }
  return lines.join('\n');
}

export function formatCloseText(args: {
  today: string;
  month: string;
  pending: FollowItem[];
}): string {
  const lines = [
    `🔴 経理AG 締め（基準日 ${args.today} / 対象月 ${args.month}）`,
    `督促期間は終了。未提出 ${args.pending.length}名`,
    '',
  ];
  if (args.pending.length === 0) {
    lines.push('全員提出済みです。');
  } else {
    for (const f of args.pending) {
      lines.push(`・${f.worker.name} <${f.worker.email}>`);
    }
  }
  return lines.join('\n');
}

function recordedNames(rows: { name: string; recorded: boolean }[]): Set<string> {
  return new Set(rows.filter((r) => r.recorded).map((r) => r.name));
}

/** Gold で新規記録された分だけ Slack へ出す。 */
export async function notifyPending(
  today: string,
  month: string,
  payload: TickPayload,
): Promise<NotifyResult> {
  const newReviewNames = recordedNames(payload.writeback.reviews);
  const newContactNames = recordedNames(payload.writeback.contacts);

  const reviews = payload.follow.needsReview.filter((f) => newReviewNames.has(f.worker.name));
  const drafts = payload.drafts.filter((d) => newContactNames.has(d.toName));
  const close = payload.writeback.closeRecorded === true;

  if (reviews.length === 0 && drafts.length === 0 && !close) {
    return { skipped: true, reason: '新規の通知対象なし（冪等）', items: [] };
  }

  const items: NotifyItem[] = [];
  const channel = REVIEW_NOTIFY.slackChannelId;

  if (reviews.length > 0) {
    const text = formatReviewText({ today, month, items: reviews });
    items.push({ kind: 'review', result: await postMessage({ channel, text }) });
  }
  if (drafts.length > 0) {
    const text = formatContactText({
      today,
      month,
      stage: payload.schedule.stage,
      drafts,
    });
    items.push({ kind: 'contact', result: await postMessage({ channel, text }) });
  }
  if (close) {
    const text = formatCloseText({
      today,
      month,
      pending: payload.follow.pending,
    });
    items.push({ kind: 'close', result: await postMessage({ channel, text }) });
  }

  return { skipped: false, items };
}

/** 部門AGが組み立てた文面を、post=true のものだけ送る。判断はしない。 */
export async function notifyPosted(
  payloads: { text: string; post: boolean }[],
): Promise<SlackPostResult[]> {
  const channel = REVIEW_NOTIFY.slackChannelId;
  const results: SlackPostResult[] = [];
  for (const p of payloads) {
    if (!p.post) continue;
    results.push(await postMessage({ channel, text: p.text }));
  }
  return results;
}
