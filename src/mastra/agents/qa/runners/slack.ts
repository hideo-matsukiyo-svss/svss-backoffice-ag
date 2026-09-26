// Slack チャンネルの新着を1周読む。質問にはスレッドで返し、承認された回答はKBへ書く。

import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../../shared/env.js';
import { writeGold } from '../../../shared/gold/writer.js';
import {
  listChannelMessages,
  listThreadReplies,
  postMessage,
  slackEnabled,
  type SlackInbound,
} from '../../../shared/slack/client.js';
import { loadKb, saveLearned } from '../data/kb-store.js';
import { pagesForQuestion } from '../data/notion-pages.js';
import type { AskerRole } from '../data/kb.js';
import { prepareQaAnswer } from '../logic/converse.js';
import { decideQaTurn, type PendingQuestion } from '../logic/inbound.js';
import { mentionMapFromEnv, parseIdList } from '../logic/mentions.js';

const SEEN = path.resolve('.data/qa-seen.json');
const PENDING = path.resolve('.data/qa-pending.json');
const CURSOR = path.resolve('.data/qa-slack-cursor.json');

const ROLES: AskerRole[] = ['ゲスト', 'BP', '社員', 'ディレクター', '経理', '法務'];

export function qaChannelId(): string {
  return env('QA_SLACK_CHANNEL_ID') ?? env('SLACK_P1_CHANNEL_ID') ?? 'C0APBUE0ZC0';
}

export function askerFor(user: string): AskerRole {
  const raw = env('QA_ROLE_BY_USER') ?? '';
  for (const pair of raw.split(',')) {
    const [id, role] = pair.split('=').map((part) => part.trim());
    if (id === user && ROLES.includes(role as AskerRole)) return role as AskerRole;
  }
  const fallback = (env('QA_DEFAULT_ROLE') ?? '社員') as AskerRole;
  return ROLES.includes(fallback) ? fallback : '社員';
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

export async function runQaSlack(): Promise<{ handled: number; notes: string[] }> {
  const notes: string[] = [];
  if (!slackEnabled()) {
    return { handled: 0, notes: ['SLACK_BOT_TOKEN が未設定です'] };
  }
  const channel = qaChannelId();
  const cursor = readJson<{ oldest?: string }>(CURSOR, {});
  const oldest = cursor.oldest ?? defaultOldest();
  const seen = new Set(readJson<string[]>(SEEN, []));
  const pending = readJson<PendingQuestion[]>(PENDING, []);
  const kb = await loadKb();
  const mentions = mentionMapFromEnv();
  const answererIds = parseIdList(env('QA_ANSWERER_IDS'));
  let handled = 0;

  const history = await listChannelMessages({ channel, oldest });
  const incoming = [...history].sort((a, b) => Number(a.ts) - Number(b.ts));
  for (const pendingItem of pending) {
    const replies = await listThreadReplies({ channel: pendingItem.channel, threadTs: pendingItem.threadTs });
    incoming.push(...replies.filter((reply) => reply.threadTs === pendingItem.threadTs && reply.ts !== pendingItem.threadTs));
  }

  let newest = cursor.oldest ?? '';
  for (const message of incoming) {
    const key = `${message.channel}:${message.ts}`;
    if (seen.has(key)) continue;
    if (message.ts > newest) newest = message.ts;
    const inThread = !!message.threadTs && message.threadTs !== message.ts;
    const asker = askerFor(message.user);
    const prepared = inThread ? undefined : await prepareQaAnswer(message.text, asker, kb);
    const pages = inThread || prepared ? [] : await pagesForQuestion(message.text);
    const turn = decideQaTurn({
      message,
      kb: [...kb, ...pages],
      pending: pending.find((item) => item.channel === message.channel && item.threadTs === message.threadTs),
      asker,
      mentions,
      answererIds,
      prepared,
    });
    seen.add(key);
    if (turn.kind === 'ignore') continue;
    handled += 1;
    if (turn.kind === 'answer') {
      await recordAnswer(message, turn.result.outcome, turn.reply, turn.result.sourceId);
      await postMessage({ channel: message.channel, threadTs: message.ts, text: turn.reply });
      if (turn.pending) pending.push(turn.pending);
      continue;
    }
    if (turn.kind === 'learned') {
      const saved = await saveLearned(turn.entry);
      kb.push(turn.entry);
      notes.push(`${turn.entry.id}: ${saved.note}`);
      await writeGold({
        id: `qa_learn_${turn.entry.id}`,
        title: `Q&A 学習: ${turn.entry.title.slice(0, 40)}`,
        domain: '法務',
        judgmentKind: '型3(兆候)',
        detection: '検知',
        triage: '自動OK',
        severity: '記録',
        rationale: turn.entry.body,
        memo: `by=${message.user} minRole=${turn.entry.minRole}`,
        decidedAt: new Date().toISOString(),
      });
    }
    await postMessage({ channel: message.channel, threadTs: message.threadTs ?? message.ts, text: turn.reply });
  }

  writeJson(SEEN, [...seen].slice(-500));
  writeJson(PENDING, pending);
  if (newest) writeJson(CURSOR, { oldest: newest });
  return { handled, notes };
}

function defaultOldest(): string {
  const minutes = Number(env('QA_SLACK_LOOKBACK_MINUTES') ?? '15');
  const span = Number.isFinite(minutes) ? minutes : 15;
  return ((Date.now() - span * 60_000) / 1000).toFixed(6);
}

async function recordAnswer(message: SlackInbound, outcome: string, reply: string, sourceId?: string) {
  await writeGold({
    id: `qa_slack_${message.channel}_${message.ts}`,
    title: `Q&A ${outcome}: ${message.text.slice(0, 40)}`,
    domain: '法務',
    judgmentKind: outcome === '回答' ? '型4(機械)' : '型3(兆候)',
    detection: outcome === '拒否' ? '要確認' : '検知',
    triage: outcome === '回答' ? '自動OK' : '人レビュー',
    severity: outcome === '回答' ? '記録' : '確認',
    rationale: reply,
    memo: `user=${message.user} source=${sourceId ?? '-'}`,
    decidedAt: new Date().toISOString(),
  });
}
