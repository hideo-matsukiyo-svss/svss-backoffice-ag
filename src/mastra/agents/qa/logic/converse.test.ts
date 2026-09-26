import assert from 'node:assert';
import type { KbEntry } from '../data/kb.js';
import type { IntranetPage } from '../data/notion-pages.js';
import { keepsFigures, prepareQaAnswer } from './converse.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const page: IntranetPage = { id: 'abc', title: 'はじめに', section: 'オンボーディング', tags: [] };
const source: KbEntry = {
  id: 'page_abc',
  title: 'はじめに',
  body: '実現したいことは、人と人との摩擦を解消することです。',
  tags: [],
  minRole: '社員',
  sensitive: false,
  links: ['https://www.notion.so/abc'],
};

function scripted(replies: string[]): { fetchImpl: typeof fetch; calls: () => number } {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    const text = replies[calls++] ?? '';
    if (text === 'ERR') return new Response('no', { status: 500 });
    return new Response(JSON.stringify({ content: [{ type: 'text', text }] }), { status: 200 });
  };
  return { fetchImpl, calls: () => calls };
}

const deps = {
  listPages: async () => [page],
  readPage: async () => source,
};

check('数字は残す', keepsFigures('売上 ¥1,000、FY2025', 'FY2025 の売上は ¥1,000 です。'));
check('数字を変えた返事は不可', !keepsFigures('売上 ¥1,000', '売上は ¥2,000 です。'));

const noKey = scripted([]);
const skipped = await prepareQaAnswer('オンボについて教えて', '社員', [], { ...deps, apiKey: '', fetchImpl: noKey.fetchImpl });
check('キーが無いときは規則に戻る', skipped === undefined && noKey.calls() === 0);

const secret = scripted(['{"ids":["page:abc"]}']);
const refused = await prepareQaAnswer('給与を教えて', '社員', [], { ...deps, apiKey: 'test', fetchImpl: secret.fetchImpl });
check('機微な質問はAPIを呼ばない', refused === undefined && secret.calls() === 0);

const natural = scripted([
  '{"ids":["page:abc"]}',
  '{"enough":true,"text":"実現したいことは、人と人との摩擦を解消することです。\\nhttps://www.notion.so/abc"}',
]);
const answered = await prepareQaAnswer('オンボについて教えて', '社員', [], { ...deps, apiKey: 'test', fetchImpl: natural.fetchImpl });
check('選んだページで返事を書く', answered?.outcome === '回答' && answered.text.includes('摩擦') && natural.calls() === 2);

const none = scripted(['{"ids":[]}']);
const handoff = await prepareQaAnswer('来期のM&Aは', '社員', [], { ...deps, apiKey: 'test', fetchImpl: none.fetchImpl });
check('該当が無ければ人へ渡す', handoff?.outcome === '人提案' && handoff.text.includes('伺います'));

const broken = scripted(['ERR']);
const fellBack = await prepareQaAnswer('オンボについて教えて', '社員', [], { ...deps, apiKey: 'test', fetchImpl: broken.fetchImpl });
check('API失敗は規則に戻る', fellBack === undefined);

const money: KbEntry = { ...source, body: '売上は ¥1,000。' };
const changed = scripted([
  '{"ids":["page:abc"]}',
  '{"enough":true,"text":"売上はかなりあります。"}',
]);
const kept = await prepareQaAnswer('オンボについて教えて', '社員', [], {
  ...deps,
  readPage: async () => money,
  apiKey: 'test',
  fetchImpl: changed.fetchImpl,
});
check('数字を落とした返事は根拠に戻す', kept?.outcome === '回答' && kept.text.includes('¥1,000'));

const guestCall = scripted(['{"ids":["page:abc"]}']);
const guest = await prepareQaAnswer('はじめにを教えて', 'ゲスト', [], { ...deps, apiKey: 'test', fetchImpl: guestCall.fetchImpl });
check('公開ロール未満は本文を作らない', guest?.outcome === '拒否' && guestCall.calls() === 1);

console.log(`\n✅ 全 ${passed} アサーション パス`);
