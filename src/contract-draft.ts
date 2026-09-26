// 法務AG 契約書ドラフト。OK前にSalesへ共有しない。
// SERVICE=商談分析 CLIENT=識学 PERIOD=2026-10〜2027-09 AMOUNT=1500000 npm run contract-draft
// 他社ひな形: OTHER="支払は90日以内。自動更新とする。" npm run contract-draft

import { runContractDraft } from './mastra/agents/houmu/runners/contract-draft.js';
import { notifyPosted } from './mastra/communicator/notify.js';
import type { ContractService } from './mastra/agents/houmu/logic/contract-draft.js';

const SERVICES: ContractService[] = ['商談分析', 'Nulab', 'Do3'];

function parseService(raw: string | undefined): ContractService {
  const v = (raw ?? '商談分析').trim() as ContractService;
  return SERVICES.includes(v) ? v : '商談分析';
}

async function main() {
  const service = parseService(process.env.SERVICE);
  const clientName = (process.env.CLIENT ?? '（相手方未設定）').trim();
  const period = (process.env.PERIOD ?? '期間未設定').trim();
  const amountYen = Number(process.env.AMOUNT ?? '0');
  const otherText = (process.env.OTHER ?? '').trim() || undefined;

  const { draft, recorded, slackText } = await runContractDraft({
    service,
    terms: { clientName, period, amountYen: Number.isFinite(amountYen) ? amountYen : 0 },
    otherText,
  });

  console.log(`\n=== 法務AG 契約書ドラフト（${service}）===`);
  console.log(draft.mention);
  if (draft.concerns.length) {
    console.log('懸念:');
    for (const c of draft.concerns) console.log(`  ・${c}`);
  }
  console.log('\n--- 本文 ---');
  console.log(draft.body);
  const posted = await notifyPosted([{ text: slackText, post: recorded }]);
  if (posted[0]) console.log(`\nSlack: ${posted[0].note}`);
  else console.log('\nSlack: 同一ドラフトは記録済み（冪等）');
  console.log('');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
