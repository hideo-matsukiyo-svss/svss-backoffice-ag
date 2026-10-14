// バクラク・GMO の連携明細を Slack にまとめ、承認済みを MF で仕訳にする。`npm run bank-feed`。

import { defaultBankFeedDeps, runBankFeed } from './mastra/agents/keiri/runners/bank-feed.js';

const run = await runBankFeed(defaultBankFeedDeps());
console.log(`${new Date().toISOString()} 新しい明細 ${run.added} 件 / 自動登録 ${run.autoRegistered} 件 / まとめ投稿 ${run.digestPosted ? 'あり' : 'なし'} / 承認分の登録 ${run.registered} 件 / 失敗 ${run.failed} 件`);
for (const note of run.notes) console.log(`- ${note}`);
