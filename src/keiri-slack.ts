// 経理AG の常駐。15秒ごとに仕訳確認スレッドの返信を読み、毎朝の連携明細も回す。`npm run keiri:slack`
// 1回だけ動かすときは KEIRI_SLACK_ONCE=1。返信はこのプロセスだけが読む（KEIRI_TALK=1）。

import { env } from './mastra/shared/env.js';
import { defaultBankFeedDeps, runBankFeed } from './mastra/agents/keiri/runners/bank-feed.js';
import {
  defaultTalkDeps,
  readFeedRules,
  readTalkState,
  runTalkOnce,
  writeTalkState,
} from './mastra/agents/keiri/runners/keiri-talk.js';

process.env.KEIRI_TALK = '1';

function stamp(): string {
  return new Date().toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false });
}

async function dailyFeed(): Promise<void> {
  const deps = defaultBankFeedDeps();
  if (deps.hour < deps.digestHour) return;
  const state = await readTalkState();
  if (state.feedRunDate === deps.today) return;
  const run = await runBankFeed({ ...deps, handleReplies: false, rules: await readFeedRules() });
  await writeTalkState({ ...(await readTalkState()), feedRunDate: deps.today });
  console.log(`${stamp()} 連携明細 新しい明細 ${run.added} 件 / 自動登録 ${run.autoRegistered} 件 / まとめ投稿 ${run.digestPosted ? 'あり' : 'なし'}`);
  for (const note of run.notes) console.log(`- ${note}`);
}

async function tick(): Promise<void> {
  try {
    await dailyFeed();
  } catch (error) {
    console.error(`${stamp()} 連携明細でエラー`, error);
  }
  try {
    const run = await runTalkOnce(defaultTalkDeps());
    if (run.handled > 0 || run.notes.length > 0) console.log(`${stamp()} 返信 ${run.handled} 件`);
    for (const note of run.notes) console.log(`- ${note}`);
  } catch (error) {
    console.error(`${stamp()} 会話でエラー`, error);
  }
}

const seconds = Math.max(5, Number(env('KEIRI_SLACK_INTERVAL_SECONDS') ?? '15') || 15);
if (env('KEIRI_SLACK_ONCE') === '1') {
  await tick();
} else {
  console.log(`${stamp()} 経理AG 待受中（${seconds}秒ごと）`);
  let running = false;
  const loop = async () => {
    if (running) return;
    running = true;
    try {
      await tick();
    } finally {
      running = false;
    }
  };
  await loop();
  setInterval(() => void loop(), seconds * 1000);
}
