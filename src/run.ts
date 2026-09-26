// Communicator の tick を1回動かすエントリ。`npm start` でこれが走ります。
// 別日: RUN_DATE=YYYY-MM-DD npm start

import { tick } from './mastra/communicator/index.js';
import { targetMonthOf } from './mastra/agents/keiri/logic/reconcile.js';
import { buildMessage } from './mastra/agents/keiri/logic/message.js';
import { REVIEW_NOTIFY } from './mastra/agents/keiri/config/notify.js';

const TODAY = process.env.RUN_DATE
  ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());

function printMessage(m: { subject: string; toName: string; to: string; body: string }, indent = '  ') {
  console.log(`${indent}件名: ${m.subject}`);
  console.log(`${indent}宛先: ${m.toName} <${m.to}>`);
  console.log(m.body.split('\n').map((l) => indent + '│ ' + l).join('\n'));
}

async function main() {
  const month = targetMonthOf(TODAY);
  const res = await tick({ today: TODAY });

  if (res.follow.status !== 'success') {
    console.error('請求フォローが正常終了しませんでした:', res.follow.status);
    if (res.follow.error) console.error(res.follow.error);
    process.exit(1);
  }

  const { schedule, follow, drafts, writeback } = res.follow.result as {
    schedule: { businessDay: number; stage: string; note: string };
    follow: { pending: { worker: { name: string; email: string; id: string; workedThisMonth: boolean; excluded: boolean } }[]; submitted: unknown[]; excluded: unknown[]; needsReview: { worker: { name: string }; reviewReasons?: string[] }[] };
    drafts: { subject: string; toName: string; to: string; body: string; stage: string }[];
    writeback: {
      contacts: { name: string; recorded: boolean }[];
      reviews: { name: string; recorded: boolean }[];
      finalized: { name: string; status: string }[];
      closeRecorded?: boolean;
    };
  };
  const notify = res.follow.notify;
  const { pending, submitted, excluded, needsReview } = follow;

  console.log(`\n=== バックオフィスAG tick（基準日: ${TODAY}）===`);

  console.log(`\n── 経理AG / 請求書フォロー（対象月 ${month}）──`);
  console.log(`今日：第${schedule.businessDay}営業日 → ステージ【${schedule.stage}】`);
  console.log(`  ${schedule.note}`);
  console.log(`突合: 未提出 ${pending.length} / 提出済み ${submitted.length} / 要確認 ${needsReview.length} / 対象外 ${excluded.length}`);
  if (schedule.stage === '対象外日') {
    console.log('  今日は営業日ではないので、連絡はしません。');
  } else if (schedule.stage === '締め') {
    console.log('  督促期間は終了（確定フェーズ）。');
    if (pending.length > 0) {
      console.log('  未提出:');
      for (const f of pending) console.log(`    ・${f.worker.name}`);
    }
  } else if (drafts.length === 0) {
    console.log('  未提出者なし。');
  } else {
    console.log(`  下書き ${drafts.length}件`);
    for (const m of drafts) {
      printMessage(m);
      console.log('');
    }
  }
  if (pending.length > 0) {
    const sample = buildMessage(
      pending[0].worker,
      month,
      '経理指示反映',
      { instruction: '恐れ入りますが、今月は締めの都合上、明日中のご送付にご協力をお願いいたします。' },
    );
    console.log('  HITL例（npm run reinstruct）:');
    printMessage(sample);
  }
  if (writeback.contacts.length > 0) {
    for (const c of writeback.contacts) {
      console.log(`  督促 ${c.name}: ${c.recorded ? '記録' : '済'}`);
    }
  }
  if (notify.skipped) console.log(`  Slack: ${notify.reason ?? 'スキップ'}`);
  else {
    for (const item of notify.items) {
      console.log(`  Slack ${item.kind}: ${item.result.note}`);
    }
    console.log(`  宛先: ${REVIEW_NOTIFY.slackChannelLabel}`);
  }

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

  console.log(`\n── 法務AG / 締結後（source=${res.houmu.source} write=${res.houmu.write}）──`);
  for (const n of res.houmu.notes) console.log(`  ${n}`);
  const done = res.houmu.items.filter((i) => !i.skipped);
  console.log(`  処理 ${done.length}件`);
  for (const i of done) {
    console.log(`  [${i.slackCase}] ${i.completion?.docTitle}${i.persistSkipped ? ` (${i.persistSkipped})` : ''}`);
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
