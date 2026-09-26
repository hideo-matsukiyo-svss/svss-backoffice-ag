// 法務AG クラウドサイン締結後。経理 tick を動かさずに単体確認する。
// CLOUDSIGN_SOURCE=gmail CLOUDSIGN_DRIVE_WRITE=0 npm run cloudsign
// 問題なければ CLOUDSIGN_DRIVE_WRITE=1 npm run cloudsign

import { runCloudsignBatch } from './mastra/agents/houmu/runners/cloudsign.js';
import { formatCloudsignPlan } from './mastra/agents/houmu/logic/cloudsign-flow.js';
import { notifyPosted } from './mastra/communicator/notify.js';

async function main() {
  const res = await runCloudsignBatch();
  const done = res.items.filter((i) => !i.skipped);
  const skipped = res.items.filter((i) => i.skipped);

  console.log(`\n=== 法務AG 締結後（source=${res.source} write=${res.write}）===`);
  for (const n of res.notes) console.log(n);
  console.log(`処理 ${done.length}件 / 除外 ${skipped.length}件`);
  for (const i of done) console.log(formatCloudsignPlan(i));

  const posted = await notifyPosted(res.slack);
  if (posted.length === 0) {
    console.log(res.write ? 'Slack: 新規なし（冪等または未記録）' : 'Slack: ドライランのため投稿しない');
  } else {
    for (const p of posted) console.log(`Slack: ${p.note}`);
  }
  console.log('');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
