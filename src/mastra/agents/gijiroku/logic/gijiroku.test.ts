import assert from 'node:assert';
import { classifyMeeting, clientsByTitle, normalizeName, type ClientRecord } from './classify.js';
import { formatProbe, jstToIso, pickCandidates, toJst } from './probe.js';
import { createCirclebackClient } from '../../../shared/circleback/client.js';

let passed = 0;
function check(label: string, cond: boolean, extra?: unknown) {
  if (!cond) {
    console.error(`✗ ${label}`, extra ?? '');
    throw new assert.AssertionError({ message: label });
  }
  console.log(`✓ ${label}`);
  passed++;
}

const clients: ClientRecord[] = [
  { pageId: 'svss', name: 'SVSS', aliases: [], domains: [] },
  { pageId: 'nulab', name: 'Nulab', aliases: ['ヌーラボ'], domains: ['nulab.com'] },
  { pageId: 'kw9', name: 'キーウェア九州', aliases: [], domains: [] },
  { pageId: 'kws', name: 'キーウェアソリューションズ', aliases: ['キーウェア'], domains: ['keyware.co.jp'] },
  { pageId: 'ac', name: 'アクティブコア', aliases: [], domains: ['activecore.jp'] },
];
const me = { name: '松清', email: 'x@svss.ltd' };

void (async () => {
  check('正規化: 株式会社・様・記号を落とす', normalizeName('株式会社ヌーラボ様_定例') === 'ヌーラボ定例');

  {
    const c = classifyMeeting({ name: 'Nulab様_マネジメント状態定義', attendees: [me] }, clients);
    check('会議名だけで顧客（社内だけの案件会議）', c.kind === 'client' && c.clients[0].pageId === 'nulab', c);
  }
  {
    const c = classifyMeeting({ name: '定例', attendees: [me, { email: 'a@sub.activecore.jp' }] }, clients);
    check('ドメインだけで顧客（サブドメイン可）', c.kind === 'client' && c.clients[0].pageId === 'ac', c);
  }
  {
    const c = classifyMeeting({ name: 'ヌーラボ定例', attendees: [{ email: 'a@nulab.com' }, { email: 'b@partner.example' }] }, clients);
    check('両方一致で顧客、未登録ドメインは残す', c.kind === 'client' && c.unmatchedDomains[0] === 'partner.example', c);
  }
  {
    const c = classifyMeeting({ name: 'SVSS 経理定例', attendees: [me] }, clients);
    check('自社名だけ・社外なしは社内', c.kind === 'internal', c);
  }
  {
    const c = classifyMeeting({ name: 'Int_AC社 打合せ', attendees: [me, { email: 'z@int-ac.example' }] }, clients);
    check('紐づかない社外ドメインは保留', c.kind === 'hold' && c.externalDomains[0] === 'int-ac.example', c);
  }
  {
    const c = classifyMeeting({ name: '面談', attendees: [me, { email: 'z@gmail.com' }] }, clients);
    check('個人メールの社外参加者は保留', c.kind === 'hold', c);
  }
  {
    const c = classifyMeeting({ name: 'ヌーラボ定例', attendees: [{ email: 'a@activecore.jp' }] }, clients);
    check('会議名とドメインが別クライアントなら保留', c.kind === 'hold', c);
  }
  {
    const hits = clientsByTitle('キーウェア九州様 定例', clients);
    check('長い名前を優先（キーウェア九州 vs 別名キーウェア）', hits.length === 1 && hits[0].pageId === 'kw9', hits);
  }

  check('JST→UTC', jstToIso('2026-11-27 12:00') === '2026-11-27T03:00:00.000Z');
  check('UTC→JST', toJst('2026-11-27T03:05:00.000Z') === '2026-11-27 12:05');
  {
    const ms = [
      { id: 1, name: 'Int_AC社 定例', createdAt: '2026-11-27T03:01:00Z' },
      { id: 2, name: 'Int_AC社 定例', createdAt: '2026-11-27T08:00:00Z' },
      { id: 3, name: '社内MTG', createdAt: '2026-11-27T03:00:00Z' },
    ];
    const hits = pickCandidates(ms, { aroundIso: '2026-11-27T03:00:00.000Z', nameIncludes: 'int_ac' });
    check('時間帯と会議名で1件に絞る', hits.length === 1 && hits[0].id === 1, hits);
  }
  {
    const out = formatProbe(
      { id: 9, name: 'X', createdAt: '2026-11-27T03:00:00Z', duration: 1800, recordingUrl: 'https://secret/rec.mp4', attendees: [{ name: '甲', email: 'k@a.jp' }] },
      [{ speaker: '甲', text: '最後の発言です', timestamp: 1790 }],
      { kind: 'internal', basis: [] },
    );
    check('録画URLを出さない', !out.includes('secret') && out.includes('録画: あり'));
    check('メールのローカル部を出さない', !out.includes('k@') && out.includes('@a.jp'));
    check('既定では本文を出さない', !out.includes('最後の発言'));
    const tail = formatProbe({ id: 9, name: 'X', createdAt: '2026-11-27T03:00:00Z' }, [{ speaker: '甲', text: '最後の発言です', timestamp: 1 }], { kind: 'internal', basis: [] }, { showTail: true });
    check('showTail のときだけ末尾を出す', tail.includes('最後の発言'));
  }

  {
    const calls: string[] = [];
    let n = 0;
    const cb = createCirclebackClient({
      apiKey: 'cb_test',
      fetch: async (url, init) => {
        calls.push(`${url} ${init.headers.Authorization}`);
        n++;
        if (n === 1) return { status: 429, headers: { get: (h) => (h === 'retry-after' ? '0' : null) }, json: async () => ({}) };
        if (n === 2) return { status: 200, headers: { get: (h) => (h === 'link' ? '<https://circleback.ai/api/meetings?cursor=c2>; rel="next"' : null) }, json: async () => [{ id: 1 }] };
        return { status: 200, headers: { get: () => null }, json: async () => [{ id: 2 }] };
      },
    });
    const ms = await cb.listMeetings({ createdAtGte: '2026-11-27T00:00:00Z' });
    check('429 は待って再試行、Link でページ送り', ms.length === 2 && calls.length === 3, calls);
    check('Bearer で送る', calls[0].endsWith('Bearer cb_test'));
    const bad = createCirclebackClient({ apiKey: 'cb_test', fetch: async () => ({ status: 401, headers: { get: () => null }, json: async () => ({ secret: 'x' }) }) });
    let msg = '';
    try { await bad.getTranscript('1'); } catch (e) { msg = (e as Error).message; }
    check('認証エラーに本文を載せない', msg === 'Circleback 認証エラー (401)', msg);
  }

  console.log(`\n✅ 全 ${passed} アサーション パス`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
