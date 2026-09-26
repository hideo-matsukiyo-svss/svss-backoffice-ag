// Q&A AG の Slack 入口。チャンネルを待ち受け、質問へスレッドで返す。
// npm run qa:slack
// 1回だけ読むときは QA_SLACK_ONCE=1 npm run qa:slack

import { env } from './mastra/shared/env.js';
import { runQaSlack } from './mastra/agents/qa/runners/slack.js';

function intervalMs(): number {
  const seconds = Number(env('QA_SLACK_INTERVAL_SECONDS') ?? '15');
  return (Number.isFinite(seconds) && seconds >= 5 ? seconds : 15) * 1000;
}

async function once(quiet: boolean): Promise<void> {
  const { handled, notes } = await runQaSlack();
  if (!quiet || handled > 0 || notes.length > 0) {
    const stamp = new Date().toLocaleTimeString('ja-JP', { hour12: false });
    console.log(`${stamp} 処理: ${handled}件`);
    for (const note of notes) console.log(note);
  }
  if (notes.some((note) => note.includes('未設定'))) process.exitCode = 1;
}

async function main() {
  if (env('QA_SLACK_ONCE') === '1') {
    await once(false);
    return;
  }
  const span = intervalMs() / 1000;
  console.log(`Q&A Slack を待受中（${span}秒ごと）。止めるときは Ctrl+C`);
  await once(false);
  if (process.exitCode) return;
  const timer = setInterval(() => {
    once(true).catch((e) => console.error(e));
  }, intervalMs());
  process.on('SIGINT', () => {
    clearInterval(timer);
    process.exit(0);
  });
  await new Promise(() => {});
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
