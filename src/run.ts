// Communicator の tick を1回動かすエントリ。`npm start` でこれが走ります。
// 別日: RUN_DATE=YYYY-MM-DD npm start

import { tick } from './mastra/communicator/index.js';

const TODAY = process.env.RUN_DATE
  ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());

async function main() {
  const res = await tick({ today: TODAY });

  console.log(`\n=== バックオフィスAG tick（基準日: ${TODAY}）===`);

  console.log(`\n── 経理AG / 請求書送付 ──`);
  console.log(`ステージ【${res.send.schedule.stage}】 ${res.send.schedule.note}`);
  if (res.send.drafts.length > 0) {
    for (const d of res.send.drafts) {
      console.log(`  下書き ${d.clientName} ¥${d.amount.toLocaleString()}（未送信）`);
    }
  }

  console.log(`\n── 経理AG / 仕訳判定（登録なし）──`);
  for (const j of res.journal.judged) {
    console.log(`  ${j.title}: ${j.action}${j.postReview ? '＋登録後要確認' : ''}`);
  }
  if (res.intake.enabled) {
    console.log(`\n── 経理AG / 仕訳取込（Slack確認 ${res.intake.posted}件）──`);
    for (const note of res.intake.notes) console.log(`  ${note}`);
  }

  if (res.extraNotify.length > 0) {
    console.log('\n── 追加Slack ──');
    for (const n of res.extraNotify) console.log(`  ${n.note}`);
  }

  console.log('\nQ&A: QUESTION="SVSSは何の会社？" npm run qa');
  console.log('契約ドラフト: SERVICE=商談分析 CLIENT=識学 npm run contract-draft\n');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
