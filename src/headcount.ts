// 請求書送付の利用人数を記録する。`npm run headcount` で走る。
//   CONTRACT=c-ca QTY=8 BY=住岡 npm run headcount
// MONTH を省くと、その日の請求対象月になる。同じ人数の再記録は変えない。

import { decideSendSchedule } from './mastra/agents/keiri/logic/invoice-send.js';
import { fetchBillingContracts } from './mastra/shared/contracts/store.js';
import { assertUsageContract, parseQuantity } from './mastra/agents/keiri/logic/headcount.js';
import { recordHeadcount } from './mastra/agents/keiri/tools/headcounts.js';

const today = process.env.RUN_DATE
  ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
const billingMonth = process.env.MONTH ?? decideSendSchedule(today).billingMonth;
const contractId = process.env.CONTRACT ?? '';
const by = process.env.BY ?? '経理';

async function main() {
  if (!contractId || process.env.QTY == null) {
    throw new Error('使い方: CONTRACT=c-ca QTY=8 BY=住岡 npm run headcount');
  }
  const contract = assertUsageContract(await fetchBillingContracts(), contractId);
  const quantity = parseQuantity(process.env.QTY);
  const result = await recordHeadcount({
    billingMonth,
    contractId,
    quantity,
    by,
    recordedAt: new Date().toISOString(),
  });
  console.log(`${contract.clientName}（${billingMonth}）の人数を ${quantity} にしました。記録者: ${by}`);
  console.log(result.changed ? '人数表を更新しました。' : '同じ人数が既にあるので、人数表は変えていません。');
  console.log(result.recorded ? '判断ログへ新規記録しました。' : '判断ログには同じ記録が既にあります。');
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
