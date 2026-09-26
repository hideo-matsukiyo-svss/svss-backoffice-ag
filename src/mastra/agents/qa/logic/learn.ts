// 人がスレッドに書いた回答だけをKBへする。機微は書かない。

import type { AskerRole, KbEntry } from '../data/kb.js';
import { looksSensitive } from './disclosure.js';

const ROLES: AskerRole[] = ['ゲスト', 'BP', '社員', 'ディレクター', '経理', '法務'];

export type ApprovedAnswer = {
  body: string;
  minRole: AskerRole;
};

export function parseApprovedAnswer(text: string): ApprovedAnswer | undefined {
  const matched = text.trim().match(/^回答[:：]\s*([\s\S]+)$/);
  if (!matched) return undefined;
  let body = matched[1].trim();
  let minRole: AskerRole = '社員';
  const roleLine = body.match(/\n公開[:：]\s*(ゲスト|BP|社員|ディレクター|経理|法務)\s*$/);
  if (roleLine && ROLES.includes(roleLine[1] as AskerRole)) {
    minRole = roleLine[1] as AskerRole;
    body = body.slice(0, roleLine.index).trim();
  }
  if (!body) return undefined;
  return { body, minRole };
}

export function learnedEntryId(question: string): string {
  return `learned_${hash(question)}`;
}

export function entryFromApproved(args: {
  question: string;
  body: string;
  minRole: AskerRole;
}): KbEntry {
  const question = args.question.trim();
  return {
    id: learnedEntryId(question),
    title: question.slice(0, 80),
    body: args.body,
    tags: [question.slice(0, 40)],
    minRole: args.minRole,
    sensitive: false,
    questions: [question],
  };
}

export function learnBlockReason(question: string, body: string): string | undefined {
  if (looksSensitive(question) || looksSensitive(body)) return '機微な内容はKBに書きません。';
  return undefined;
}

function hash(s: string): string {
  let h = 0;
  for (const ch of s.trim()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h.toString(36);
}
