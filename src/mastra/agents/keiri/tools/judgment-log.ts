// 経理AG → Gold のアダプタ。
// 判断の意味（督促連絡 / 要確認 / 経理指示）は経理が持ち、共通 writer に渡す。

import type { JudgmentEntry } from '../logic/judgment.js';
import { writeGold, listGold } from '../../../shared/gold/writer.js';

function goldFields(entry: JudgmentEntry): {
  トリアージ: string;
  検知結果: string;
  重要度: string;
  ステータス: string | null;
} {
  switch (entry.type) {
    case '要確認エスカレ':
      return { トリアージ: '人レビュー', 検知結果: '要確認', 重要度: '確認', ステータス: '承認待ち' };
    case '経理指示による再連絡':
      return { トリアージ: '人レビュー', 検知結果: '検知', 重要度: '確認', ステータス: '承認待ち' };
    case '締め確定':
      return { トリアージ: '自動OK', 検知結果: '検知', 重要度: '記録', ステータス: null };
    default: // 督促連絡
      return { トリアージ: '自動OK', 検知結果: '検知', 重要度: '記録', ステータス: null };
  }
}

export async function recordJudgment(
  entry: JudgmentEntry,
): Promise<{ recorded: boolean; entry: JudgmentEntry }> {
  const g = goldFields(entry);
  const { recorded } = await writeGold({
    id: entry.id,
    title: `${entry.type}: ${entry.workerName}（${entry.targetMonth}）`,
    domain: '経理',
    judgmentKind: '型4(機械)',
    detection: g.検知結果,
    triage: g.トリアージ,
    severity: g.重要度,
    status: g.ステータス,
    rationale: entry.instruction || '',
    memo: `対象月:${entry.targetMonth} / ${entry.workerName} / 判断者:${entry.decidedBy}`,
    decidedAt: entry.decidedAt,
  });
  return { recorded, entry };
}

/** 記録済みの判断を読む（確認用） */
export async function listJudgments(): Promise<JudgmentEntry[]> {
  const all = await listGold();
  return all.map((r) => ({
    id: r.id,
    type: '',
    workerId: '',
    workerName: '',
    targetMonth: '',
    instruction: r.rationale,
    decidedBy: '',
    decidedAt: r.decidedAt ?? '',
  }));
}
