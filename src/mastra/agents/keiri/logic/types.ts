// 経理AG（請求書フォロー）で扱うデータの型。
// ★督促の対象は「稼働したのに請求書をまだ出していない業務委託者（＝未提出者）」。
//   提出判定は4条件（差出人一致・件名が請求書らしい・PDF添付あり・対象月一致）。
//   曖昧なものは自動確定せず「要確認」にしてSlackで人へ振る。

import type { Worker } from '../../../shared/silver/types.js';
export type { Worker };

/** 提出状況（4分類） */
export type FollowStatus = '未提出' | '提出済み' | '対象外' | '要確認';

/**
 * invoice@svss.ltd 受信メール（原本層）から拾える「提出の痕跡」。
 * 今はモック。将来は実際の受信メールから作る。
 */
export type Submission = {
  fromEmail: string;
  workerName?: string;
  receivedAt: string;   // "YYYY-MM-DD"
  subject: string;
  hasPdf: boolean;
  targetMonth: string;  // "YYYY-MM"
};

/** 1人ぶんの突合結果 */
export type WorkerFollow = {
  worker: Worker;
  status: FollowStatus;
  matchedSubmission?: Submission;
  candidates?: Submission[];
  reviewReasons?: string[];
};

/** 突合の全体結果（4分類） */
export type ReconcileResult = {
  pending: WorkerFollow[];
  submitted: WorkerFollow[];
  excluded: WorkerFollow[];
  needsReview: WorkerFollow[];
};
