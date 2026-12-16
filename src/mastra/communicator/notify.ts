// Communicator の通知。判断は持たない。
// 部門AGが組み立てた文面のうち、送ってよいもの（post=true）だけを Slack へ出す。

import { postMessage, type SlackPostResult } from '../shared/slack/client.js';
import { REVIEW_NOTIFY } from '../agents/keiri/config/notify.js';

type Post = (args: { channel: string; text: string }) => Promise<SlackPostResult>;

/** 部門AGが組み立てた文面を、post=true のものだけ送る。判断はしない。 */
export async function notifyPosted(
  payloads: { text: string; post: boolean }[],
  post: Post = postMessage,
): Promise<SlackPostResult[]> {
  const channel = REVIEW_NOTIFY.slackChannelId;
  const results: SlackPostResult[] = [];
  for (const p of payloads) {
    if (!p.post) continue;
    results.push(await post({ channel, text: p.text }));
  }
  return results;
}
