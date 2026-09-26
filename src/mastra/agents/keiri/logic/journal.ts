// MF仕訳の判定。材料が揃えば自律登録。矛盾は人に聞く。登録そのものはまだしない。

export type JournalAction = '自律登録' | '質問' | '締め承認待ち';

export type JournalTx = {
  id: string;
  title: string;
  amount: number;
  materialsOk: boolean;
  contradiction: boolean;
  closedMonth: boolean;
  isNewDeal: boolean;
};

export type JournalJudge = {
  id: string;
  title: string;
  action: JournalAction;
  postReview: boolean;
  question?: string;
};

export const NEW_DEAL_REVIEW_YEN = 100_000;

export function judgeJournal(tx: JournalTx): JournalJudge {
  if (tx.contradiction || !tx.materialsOk) {
    return {
      id: tx.id,
      title: tx.title,
      action: '質問',
      postReview: false,
      question: tx.contradiction
        ? '根拠が矛盾しています。経理担当者の判断が必要です。'
        : '判断材料が不足しています。証憑・契約・規定を補足してください。',
    };
  }
  if (tx.closedMonth) {
    return {
      id: tx.id,
      title: tx.title,
      action: '締め承認待ち',
      postReview: false,
    };
  }
  return {
    id: tx.id,
    title: tx.title,
    action: '自律登録',
    postReview: tx.isNewDeal && tx.amount >= NEW_DEAL_REVIEW_YEN,
  };
}

export function judgeAll(txs: JournalTx[]): JournalJudge[] {
  return txs.map(judgeJournal);
}
