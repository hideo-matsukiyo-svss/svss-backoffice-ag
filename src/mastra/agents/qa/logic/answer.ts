// Q&A取りまとめ。開示はルール。回答は KB ヒット（LLM前の規則）。根拠不足は人提案。

import { KB, type AskerRole, type KbEntry } from '../data/kb.js';
import { looksSensitive, refuseTarget, roleAllowed, suggestPerson } from './disclosure.js';

export type QaOutcome = '回答' | '拒否' | '人提案';

export type QaResult = {
  outcome: QaOutcome;
  question: string;
  asker: AskerRole;
  text: string;
  sourceId?: string;
  sourceTitle?: string;
  sourceBody?: string;
  links?: string[];
  followUp?: string;
};

function score(entry: KbEntry, q: string): number {
  const n = q.normalize('NFKC').toLowerCase();
  if (entry.questions?.some((item) => item.normalize('NFKC').toLowerCase() === n)) return 100;
  let s = 0;
  for (const tag of entry.tags) {
    if (tag.length >= 2 && n.includes(tag.toLowerCase())) s += 2;
  }
  if (n.includes(entry.title.normalize('NFKC').toLowerCase().slice(0, 4))) s += 1;
  return s;
}

export function answerQuestion(question: string, asker: AskerRole, kb: KbEntry[] = KB): QaResult {
  const q = question.trim();
  if (looksSensitive(q)) {
    const t = refuseTarget(asker);
    return {
      outcome: '拒否',
      question: q,
      asker,
      text: `${t.reason}。聞く人: ${t.name}`,
    };
  }

  const ranked = kb.map((e) => ({ e, s: score(e, q) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);

  const hit = ranked[0]?.e;
  if (!hit) {
    return {
      outcome: '人提案',
      question: q,
      asker,
      text: `私が確認できる範囲に適切な回答を見つけられないので、${suggestPerson(q)}さんに伺います。`,
    };
  }
  if (!roleAllowed(asker, hit)) {
    const t = refuseTarget(asker);
    return {
      outcome: '拒否',
      question: q,
      asker,
      text: `${t.reason}。聞く人: ${t.name}`,
      sourceId: hit.id,
    };
  }
  return {
    outcome: '回答',
    question: q,
    asker,
    text: hit.body,
    sourceId: hit.id,
    sourceTitle: hit.title,
    sourceBody: hit.body,
    links: hit.links,
    followUp: hit.followUp,
  };
}

/** Slack に出す文面。本文は短く、続きの一手とリンクだけ足す。 */
export function formatQaSlack(r: QaResult): string {
  if (r.outcome !== '回答') return r.text;
  const links = [...new Set((r.links ?? []).map((item) => item.trim()).filter(Boolean))]
    .filter((link) => !r.text.includes(link));
  const id = r.sourceId ?? '';
  const title = (r.sourceTitle ?? '').trim();
  let body = r.text.trim();
  let note = (r.followUp ?? '').trim();

  if (id.startsWith('page_') && !id.startsWith('page_finance_') && title) {
    body = `「${title}」に、次のようにありました。\n\n${body}`;
    if (!note) note = links.length > 1 ? '関連リンクです。' : '続きはこちらです。';
  } else if (!note && links.length > 0) {
    note = '詳しくはこちらにあります。';
  }

  const tail = [note, ...links].filter(Boolean);
  if (tail.length === 0) return body;
  return [body, '', ...tail].join('\n');
}
