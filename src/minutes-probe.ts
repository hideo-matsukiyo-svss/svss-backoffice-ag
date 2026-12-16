// 議事録AG Circleback 疎通試験（手動・読み取りのみ。Notion へは書かない）。
// キーは 1Password から渡す:
//   op run --env-file=.env.op -- npm run minutes:probe
// 会議の指定（どちらか）:
//   MEETING_ID=12345                                 共有リンク等で分かっている会議ID
//   MEETING_AT="2026-11-27 12:00" MEETING_NAME=Int_AC  開催予定(JST)の前後90分＋会議名の手がかり
// 末尾3区間を画面に出すときだけ SHOW_TAIL=1

import { env } from './mastra/shared/env.js';
import { createCirclebackClient } from './mastra/shared/circleback/client.js';
import { loadClients } from './mastra/agents/gijiroku/data/clients.js';
import { classifyMeeting } from './mastra/agents/gijiroku/logic/classify.js';
import { formatProbe, jstToIso, pickCandidates, toJst } from './mastra/agents/gijiroku/logic/probe.js';

async function main() {
  const cb = createCirclebackClient();
  let meetingId = env('MEETING_ID');

  if (!meetingId) {
    const at = env('MEETING_AT');
    if (!at) throw new Error('MEETING_ID か MEETING_AT を指定してください');
    const around = jstToIso(at);
    const from = new Date(Date.parse(around) - 3 * 3600_000).toISOString();
    const to = new Date(Date.parse(around) + 3 * 3600_000).toISOString();
    const all = await cb.listMeetings({ createdAtGte: from, createdAtLte: to, ownership: 'All' });
    const hits = pickCandidates(all, { aroundIso: around, nameIncludes: env('MEETING_NAME') });
    console.log(`候補 ${hits.length}件（前後3時間の会議 ${all.length}件中）`);
    for (const m of hits) console.log(`  ${m.id}  ${toJst(m.createdAt)}  ${m.name}`);
    if (hits.length !== 1) {
      console.log('1件に絞れないため、ここで止めます。MEETING_ID で指定してください。');
      return;
    }
    meetingId = String(hits[0].id);
  }

  const [meeting, transcript, clients] = await Promise.all([
    cb.getMeeting(meetingId),
    cb.getTranscript(meetingId),
    loadClients(),
  ]);
  const classification = classifyMeeting(meeting, clients);

  console.log('\n=== Circleback 疎通試験（読み取りのみ・Notion書き込みなし）===');
  console.log(formatProbe(meeting, transcript, classification, { showTail: env('SHOW_TAIL') === '1' }));
  if (transcript.length === 0) console.log('\n⚠ 文字起こしが空です。本番ではこの会議は保存せず確認依頼になります。');
  console.log('');
}

main().catch((e) => {
  // スタックや応答本文は出さない（キー・本文を含みうる）
  console.error(`失敗: ${(e as Error).message}`);
  process.exit(1);
});
