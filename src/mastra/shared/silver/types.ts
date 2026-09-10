// 稼働者リスト(Silver)の共通型。経理・法務など部門AGが共有して読む。
// 請求書提出ステータスなど部門固有の列は、書き込み時に各AGが渡す。

/** 稼働者リスト(Silver層)の1人 */
export type Worker = {
  id: string;
  name: string;
  email: string;
  workedThisMonth: boolean; // 今月の稼働があったか
  excluded: boolean;        // 対象外フラグ（今月は請求不要／既に別処理 等）
  excludedReason?: string;
  lastContactedAt?: string; // 最終連絡日 "YYYY-MM-DD"
};
