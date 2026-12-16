// Slack 投稿の共通コネクタ。判断は持たない。
// トークンが無ければモック（ログのみ）。実投稿は chat.postMessage。

import { env } from '../env.js';

export function slackEnabled(): boolean {
  return !!env('SLACK_BOT_TOKEN');
}

export type SlackPost = {
  channel: string;
  text: string;
  threadTs?: string;
};

export type SlackInbound = {
  channel: string;
  ts: string;
  threadTs?: string;
  user: string;
  text: string;
  botId?: string;
  latestReply?: string;
};

export type SlackPostResult = {
  ok: boolean;
  mocked: boolean;
  ts?: string;
  note: string;
};

/** 1件投稿する。失敗しても throw せず結果を返す（呼び出し側の他処理を止めない）。 */
export async function postMessage(post: SlackPost): Promise<SlackPostResult> {
  if (!slackEnabled()) {
    return {
      ok: true,
      mocked: true,
      note: `モック: ${post.channel} へ投稿（SLACK_BOT_TOKEN 未設定）`,
    };
  }

  try {
    const res = await fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env('SLACK_BOT_TOKEN')}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        channel: post.channel,
        text: post.text,
        thread_ts: post.threadTs,
        unfurl_links: false,
        unfurl_media: false,
      }),
    });
    const json = (await res.json()) as { ok?: boolean; ts?: string; error?: string };
    if (!json.ok) {
      return { ok: false, mocked: false, note: `Slack API error: ${json.error ?? res.status}` };
    }
    return { ok: true, mocked: false, ts: json.ts, note: 'posted' };
  } catch (e) {
    return { ok: false, mocked: false, note: `Slack 送信失敗: ${(e as Error).message}` };
  }
}

type SlackApiMessage = {
  user?: string;
  bot_id?: string;
  text?: string;
  ts?: string;
  thread_ts?: string;
  subtype?: string;
  latest_reply?: string;
};

function asInbound(channel: string, row: SlackApiMessage): SlackInbound | undefined {
  if (!row.ts || !row.text || row.subtype) return undefined;
  return {
    channel,
    ts: row.ts,
    threadTs: row.thread_ts,
    user: row.user ?? '',
    text: row.text,
    botId: row.bot_id,
    latestReply: row.latest_reply,
  };
}

async function slackGet(method: string, params: Record<string, string>): Promise<SlackApiMessage[]> {
  const url = new URL(`https://slack.com/api/${method}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${env('SLACK_BOT_TOKEN')}` } });
  const json = (await res.json()) as { ok?: boolean; messages?: SlackApiMessage[]; error?: string };
  if (!json.ok) throw new Error(`Slack API error: ${json.error ?? res.status}`);
  return json.messages ?? [];
}

/** チャンネルの新しい発言。トークンが無いときは空。 */
export async function listChannelMessages(args: {
  channel: string;
  oldest?: string;
}): Promise<SlackInbound[]> {
  if (!slackEnabled()) return [];
  const params: Record<string, string> = { channel: args.channel, limit: '100' };
  if (args.oldest) params.oldest = args.oldest;
  const rows = await slackGet('conversations.history', params);
  return rows.flatMap((row) => {
    const msg = asInbound(args.channel, row);
    return msg ? [msg] : [];
  });
}

/** スレッドの返信。トークンが無いときは空。 */
export async function listThreadReplies(args: {
  channel: string;
  threadTs: string;
}): Promise<SlackInbound[]> {
  if (!slackEnabled()) return [];
  const rows = await slackGet('conversations.replies', {
    channel: args.channel,
    ts: args.threadTs,
    limit: '100',
  });
  return rows.flatMap((row) => {
    const msg = asInbound(args.channel, row);
    return msg ? [msg] : [];
  });
}
