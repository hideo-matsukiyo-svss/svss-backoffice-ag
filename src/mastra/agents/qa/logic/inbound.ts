// Slack の1発言を、回答・人へのメンション・KB反映のいずれかに振り分ける。

import type { SlackInbound } from '../../../shared/slack/client.js';
import type { AskerRole, KbEntry } from '../data/kb.js';
import { answerQuestion, formatQaSlack, type QaResult } from './answer.js';
import { entryFromApproved, learnBlockReason, parseApprovedAnswer } from './learn.js';
import { mentionLine, type MentionMap } from './mentions.js';

export type PendingQuestion = {
  channel: string;
  threadTs: string;
  question: string;
  asker: AskerRole;
};

export type QaTurn =
  | { kind: 'ignore'; reason: string }
  | { kind: 'answer'; reply: string; result: QaResult; pending?: PendingQuestion }
  | { kind: 'learned'; reply: string; entry: KbEntry }
  | { kind: 'rejected-learn'; reply: string };

export function formatQaThreadReply(result: QaResult, mention?: string): string {
  const base = formatQaSlack(result);
  if (result.outcome !== '人提案' || !mention) return base;
  return [
    base,
    '',
    mention,
    'このスレッドに次の形で返信すると、次回からAGが答えます。',
    '回答: （文面）',
    '公開: 社員',
  ].join('\n');
}

export function decideQaTurn(input: {
  message: SlackInbound;
  kb: KbEntry[];
  pending?: PendingQuestion;
  asker: AskerRole;
  mentions: MentionMap;
  answererIds: string[];
  prepared?: QaResult;
}): QaTurn {
  const msg = input.message;
  if (msg.botId || !msg.user || !msg.text.trim()) return { kind: 'ignore', reason: 'botまたは空' };

  const inThread = !!msg.threadTs && msg.threadTs !== msg.ts;
  if (inThread) {
    const pending = input.pending;
    if (!pending || pending.channel !== msg.channel || pending.threadTs !== msg.threadTs) {
      return { kind: 'ignore', reason: '対象外のスレッド' };
    }
    const approved = parseApprovedAnswer(msg.text);
    if (!approved) return { kind: 'ignore', reason: '回答形式ではない' };
    if (!input.answererIds.includes(msg.user)) {
      return { kind: 'rejected-learn', reply: 'このKBへ書けるのは指定した回答者だけです。' };
    }
    const blocked = learnBlockReason(pending.question, approved.body);
    if (blocked) return { kind: 'rejected-learn', reply: blocked };
    const entry = entryFromApproved({
      question: pending.question,
      body: approved.body,
      minRole: approved.minRole,
    });
    return {
      kind: 'learned',
      entry,
      reply: '覚えました。次回からこの文面で答えます。',
    };
  }

  const result = input.prepared ?? answerQuestion(msg.text, input.asker, input.kb);
  const pending = result.outcome === '人提案'
    ? { channel: msg.channel, threadTs: msg.ts, question: result.question, asker: input.asker }
    : undefined;
  return {
    kind: 'answer',
    result,
    pending,
    reply: formatQaThreadReply(
      result,
      result.outcome === '人提案' ? mentionLine(result.question, input.mentions) : undefined,
    ),
  };
}
