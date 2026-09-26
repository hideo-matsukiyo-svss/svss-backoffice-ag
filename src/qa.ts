// Q&A AG のエントリ。Slackイベントの代わりに CLI から1問。
// QUESTION="SVSSは何の会社？" ASKER=ゲスト npm run qa

import { runAsk } from './mastra/agents/qa/runners/ask.js';
import { notifyPosted } from './mastra/communicator/notify.js';
import type { AskerRole } from './mastra/agents/qa/data/kb.js';

const ROLES: AskerRole[] = ['ゲスト', 'BP', '社員', 'ディレクター', '経理', '法務'];

function parseRole(raw: string | undefined): AskerRole {
  const v = (raw ?? '社員').trim() as AskerRole;
  return ROLES.includes(v) ? v : '社員';
}

async function main() {
  const question = (process.env.QUESTION ?? '').trim();
  if (!question) {
    console.error('QUESTION を指定してください。例: QUESTION="SVSSは何の会社？" npm run qa');
    process.exit(1);
  }
  const asker = parseRole(process.env.ASKER);
  const { result, recorded, slackText } = await runAsk(question, asker);
  console.log(`\n=== Q&A AG ===`);
  console.log(`ロール: ${asker} / 結果: ${result.outcome}`);
  console.log(result.text);
  const posted = await notifyPosted([{ text: slackText, post: recorded }]);
  if (posted[0]) console.log(`Slack: ${posted[0].note}`);
  else console.log('Slack: 同一質問は記録済み（冪等）');
  console.log('');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
