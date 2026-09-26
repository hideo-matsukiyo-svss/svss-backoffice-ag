import { writeGold } from '../../../shared/gold/writer.js';
import { MOCK_JOURNALS } from '../data/journals.mock.js';
import { judgeAll, type JournalJudge } from '../logic/journal.js';

export type JournalRun = {
  judged: JournalJudge[];
  slack: { text: string; post: boolean }[];
};

export async function runJournalBatch(
  today: string,
  opts: { record?: boolean } = {},
): Promise<JournalRun> {
  const judged = judgeAll(MOCK_JOURNALS);
  const auto = judged.filter((j) => j.action === '自律登録').length;
  const ask = judged.filter((j) => j.action === '質問').length;
  const close = judged.filter((j) => j.action === '締め承認待ち').length;
  const review = judged.filter((j) => j.postReview).length;
  const text =
    `📒 経理AG 仕訳判定（登録は未実行）\n` +
    `自律登録 ${auto} / 質問 ${ask} / 締め承認 ${close} / 登録後要確認 ${review}\n` +
    judged.map((j) => `・${j.title}: ${j.action}${j.postReview ? '＋要確認' : ''}`).join('\n');

  if (!opts.record) {
    return { judged, slack: [] };
  }
  const { recorded } = await writeGold({
    id: `${today}_keiri_journal_batch`,
    title: `仕訳判定バッチ（${today}）`,
    domain: '経理',
    judgmentKind: '型4(機械)',
    detection: ask > 0 ? '要確認' : '検知',
    triage: ask > 0 ? '人レビュー' : '自動OK',
    severity: ask > 0 ? '確認' : '記録',
    rationale: text,
    memo: 'postJournals はまだ呼ばない',
    decidedAt: new Date().toISOString(),
  });

  return { judged, slack: [{ text, post: recorded }] };
}
