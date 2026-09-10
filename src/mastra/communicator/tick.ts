// Communicator の tick＝受付・起動だけ。業務判断は持たない。
// 今は入口が分かれているので、登録された部門ワークフローを順に回すハブ。
// 入口が混ざる／AG横断の段取りが必要になったら、ここにルーター／オーケストレーターを増築する。

import { invoiceFollowWorkflow } from '../agents/keiri/workflows/invoice-follow.workflow.js';

export type TickInput = {
  today: string;
};

/** 1回の tick。まずは経理AGの請求フォローだけを起動する。 */
export async function tick(input: TickInput) {
  const run =
    (await (invoiceFollowWorkflow as any).createRunAsync?.()) ??
    (await (invoiceFollowWorkflow as any).createRun());
  return run.start({ inputData: { today: input.today } });
}
