import { writeGold } from '../../../shared/gold/writer.js';
import { loadKb } from '../data/kb-store.js';
import { pagesForQuestion } from '../data/notion-pages.js';
import { answerQuestion, formatQaSlack, type QaResult } from '../logic/answer.js';
import { prepareQaAnswer } from '../logic/converse.js';
import type { AskerRole } from '../data/kb.js';

export async function runAsk(question: string, asker: AskerRole): Promise<{
  result: QaResult;
  recorded: boolean;
  slackText: string;
}> {
  const faq = await loadKb();
  const prepared = await prepareQaAnswer(question, asker, faq);
  const pages = prepared ? [] : await pagesForQuestion(question);
  const result = prepared ?? answerQuestion(question, asker, [...faq, ...pages]);
  const slackText = formatQaSlack(result);
  const { recorded } = await writeGold({
    id: `qa_${asker}_${hash(question)}`,
    title: `Q&A ${result.outcome}: ${question.slice(0, 40)}`,
    domain: '法務',
    judgmentKind: result.outcome === '回答' ? '型4(機械)' : '型3(兆候)',
    detection: result.outcome === '拒否' ? '要確認' : '検知',
    triage: result.outcome === '回答' ? '自動OK' : '人レビュー',
    severity: result.outcome === '回答' ? '記録' : '確認',
    rationale: slackText,
    memo: `asker=${asker} source=${result.sourceId ?? '-'}`,
    decidedAt: new Date().toISOString(),
  });
  return { result, recorded, slackText };
}

function hash(s: string): string {
  let h = 0;
  for (const ch of s.trim()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h.toString(36);
}
