import assert from 'node:assert/strict';
import test from 'node:test';
import { runBankFeed, type BankFeedDeps } from '../../runners/bank-feed.js';
import { applyFeedReplies, digestText, parseFeedReply, type FeedItem, type FeedLedger } from './ledger.js';
import { createFeedClient, journalizeRequest, periodRanges, type FeedClient, type JournalizeRequest } from './mf-feed.js';
import { contentKey, headKey, isRoutine, suggest, type ConnectedSub, type FeedTxn, type PastJournal } from './suggest.js';

const card: ConnectedSub = { id: 'sub-card%3D', name: 'バクラクビジネスカード', serviceName: 'バクラクビジネスカード', accountId: 'acc-card%3D', subAccountId: 'sub-bakuraku%3D' };
const bank: ConnectedSub = { id: 'sub-bank%3D', name: '普通預金', serviceName: 'GMOあおぞらネット銀行', accountId: 'acc-bank%3D' };

const cardSide = { accountId: 'acc-card%3D', accountName: '未払金（クレカ）', subAccountId: 'sub-bakuraku%3D', subAccountName: 'バクラク', taxName: '対象外' };
const comm = { accountId: 'acc-comm%3D', accountName: '通信費', taxId: 'tax-10%3D', taxName: '課仕 10%', invoiceKind: 'INVOICE_KIND_QUALIFIED' };
const ads = { accountId: 'acc-ads%3D', accountName: '広告宣伝費', taxId: 'tax-10%3D', taxName: '課仕 10%' };

const PREFIX = 'Corp_コーポレートデジタルインフラコストマネジメントカード(コーポレート)_';

function past(date: string, remark: string, debit: PastJournal['debit'], credit: PastJournal['credit']): PastJournal {
  return { date, remark, debit, credit };
}

function txn(id: string, content: string, value: number, sub = card, side: FeedTxn['side'] = 'EXPENSE', date = '2026-10-12'): FeedTxn {
  return { id, date, content, side, value, connectedSubAccountId: sub.id };
}

test('取引内容から金額・通貨・決済番号を落とす', () => {
  assert.equal(contentKey(`${PREFIX}ANTHROPIC 110.19 USD`), contentKey(`${PREFIX}ANTHROPIC 88.09 USD`));
  assert.equal(contentKey('コーポレートマーケティングコスト_FACEBK *5CCR4BSAS4'), 'コーポレートマーケティングコスト_FACEBK');
  assert.equal(headKey(`${PREFIX}ZAPIER.COM/CHARGE`), `${contentKey(PREFIX)}ZAPIER`);
  assert.equal(headKey('振込 カ)ABC'), undefined);
  assert.equal(contentKey(`${PREFIX}ＭＩＣＲＯＳＯＦＴ－Ｇ１８７９７９５８２`), contentKey(`${PREFIX}ＭＩＣＲＯＳＯＦＴ－Ｇ１９００５７２８１`));
  assert.equal(
    contentKey('Visaデビット利用 海外 NOTION F57C215-0054 承認番号:495335 TID:346280115822204'),
    contentKey('Visaデビット利用 海外 NOTION F57C215-0054 承認番号:111111 TID:222222222222222'),
  );
});

test('デビットは加盟店で見て、「Visaデビット利用」だけでは一致させない', () => {
  const bankSide = { accountId: 'acc-bank%3D', accountName: '普通預金' };
  const history = [
    past('2026-09-07', 'Visaデビット利用 海外 NOTION F57C215-0054 承認番号:1 TID:1', comm, bankSide),
    past('2026-09-08', 'Visaデビット利用 国内 AMAZON.CO.JP 承認番号:2 TID:2', ads, bankSide),
  ];
  const notion = suggest(txn('t1', 'Visaデビット利用 海外 NOTION XYZ 承認番号:9 TID:9', 2153, bank), bank, history);
  assert.equal(notion?.counter.accountName, '通信費');
  assert.equal(suggest(txn('t2', 'Visaデビット利用 国内 MONOTARO 承認番号:9 TID:9', 5000, bank), bank, history), undefined);
});

test('カード名が違っても、同じ取引先の過去仕訳があれば案にする', () => {
  const history = [past('2026-09-01', '開発_ツール_CLOUDFLARE 5.00 USD', comm, cardSide)];
  assert.equal(suggest(txn('t1', `${PREFIX}CLOUDFLARE 57.75 USD`, 9354), card, history)?.counter.accountName, '通信費');
});

test('同じ口座・同じ取引内容の過去仕訳で、いちばん多い相手科目を案にする', () => {
  const history = [
    past('2026-09-01', `${PREFIX}ANTHROPIC 100.00 USD`, comm, cardSide),
    past('2026-09-08', `${PREFIX}ANTHROPIC 90.00 USD`, comm, cardSide),
    past('2026-09-15', `${PREFIX}ANTHROPIC 80.00 USD`, ads, cardSide),
    past('2026-09-20', `${PREFIX}ANTHROPIC 70.00 USD`, ads, { ...cardSide, accountId: 'other-card' }),
  ];
  const proposal = suggest(txn('t1', `${PREFIX}ANTHROPIC 110.19 USD`, 17845), card, history);
  assert.equal(proposal?.counter.accountName, '通信費');
  assert.equal(proposal?.votes, 2);
  assert.equal(proposal?.total, 3);
  assert.equal(proposal?.basis, '同じ取引内容');
});

test('取引内容が初めてでも、同じ取引先の過去仕訳があれば案にする。無ければ作らない', () => {
  const history = [past('2026-09-01', `${PREFIX}ANTHROPIC* CLAUDE TEAM 9.74 USD`, comm, cardSide)];
  assert.equal(suggest(txn('t1', `${PREFIX}ANTHROPIC 110.19 USD`, 1), card, history)?.basis, '同じ取引先');
  assert.equal(suggest(txn('t2', `${PREFIX}MIRO.COM 176.00 USD`, 1), card, history), undefined);
});

test('入金は口座が借方の過去仕訳から、貸方の科目を案にする', () => {
  const bankSide = { accountId: 'acc-bank%3D', accountName: '普通預金' };
  const receivable = { accountId: 'acc-ar%3D', accountName: '売掛金', subAccountId: 'ar-x%3D', subAccountName: '株式会社X' };
  const history = [
    past('2026-09-30', '振込 カ)エツクス', bankSide, receivable),
    past('2026-09-30', '振込 カ)エツクス', receivable, bankSide),
  ];
  const proposal = suggest(txn('t1', '振込 カ)エツクス', 550000, bank, 'INCOME'), bank, history);
  assert.equal(proposal?.counter.accountName, '売掛金');
  assert.equal(proposal?.votes, 1);
});

test('返信は1行目の定型だけを読み、番号を拾う', () => {
  assert.deepEqual(parseFeedReply('登録してよい'), { kind: '登録' });
  assert.deepEqual(parseFeedReply('登録してよい 1, 3、５\nよろしく'), { kind: '登録', numbers: [1, 3, 5] });
  assert.deepEqual(parseFeedReply('保留 2'), { kind: '保留', numbers: [2] });
  assert.equal(parseFeedReply('確認しました'), undefined);
  assert.equal(parseFeedReply('登録してよいです'), undefined);
});

function item(no: number, withProposal = true): FeedItem {
  return {
    txnId: `t${no}`,
    date: '2026-10-12',
    content: `明細${no}`,
    side: 'EXPENSE',
    value: 1000,
    source: 'バクラク',
    status: withProposal ? '確認待ち' : '案なし',
    proposal: withProposal ? { counter: comm, votes: 1, total: 1, basis: '同じ取引内容' } : undefined,
    no,
    digestTs: '100.0',
  };
}

test('返信は古い順に当て、ボットとまとめより前の投稿は無視する', () => {
  const items = [item(1), item(2), item(3, false)];
  const { items: next, notes } = applyFeedReplies(items, '100.0', [
    { ts: '103.0', text: '登録してよい 1 3' },
    { ts: '101.0', text: '保留 1' },
    { ts: '102.0', text: '登録してよい', botId: 'B1' },
    { ts: '99.0', text: '登録してよい' },
  ]);
  assert.equal(next[0].approved, true);
  assert.equal(next[0].status, '確認待ち');
  assert.equal(next[1].approved, undefined);
  assert.equal(next[2].approved, undefined);
  assert.deepEqual(notes, ['3番は仕訳案が無いので登録しません']);
});

test('まとめには番号・金額・仕訳案と返信の書き方が入る', () => {
  const text = digestText([item(1), item(2, false)], '2026-10-14');
  assert.match(text, /1\. 10\/12 バクラク　明細1　出金 1,000円/);
  assert.match(text, /案：借方 通信費（課仕 10%・適格）/);
  assert.match(text, /案なし/);
  assert.match(text, /登録してよい 1 3/);
});

test('仕訳化はIDをMFが返した形のまま、相手科目と摘要を本文で送る', async () => {
  const calls: { url: string; body?: string }[] = [];
  const fetchImpl = async (input: string, init?: RequestInit) => {
    calls.push({ url: input, body: init?.body as string | undefined });
    return new Response(JSON.stringify({ journal: { id: 'j-1' } }), { status: 201 });
  };
  const client = createFeedClient({ officeCode: '1234-5678', accessToken: 'jwt', fetchImpl });
  const created = await client.journalize(journalizeRequest('tx%2B1%3D', comm, '摘要'));
  assert.equal(created.journalId, 'j-1');
  assert.equal(calls[0].url, 'https://api-accounting.moneyforward.com/api/v3/transactions/journalize?office_code=1234-5678');
  const body = JSON.parse(calls[0].body!) as JournalizeRequest;
  assert.deepEqual(body, {
    transaction_id: 'tx%2B1%3D',
    account_id: 'acc-comm%3D',
    tax_id: 'tax-10%3D',
    invoice_kind: 'INVOICE_KIND_QUALIFIED',
    remark: '摘要',
  });
});

test('仕訳一覧は会計期間ごとに区切って読む', () => {
  const office = {
    accounting_periods: [
      { start_date: '2026-05-01', end_date: '2027-04-30' },
      { start_date: '2025-05-01', end_date: '2026-04-30' },
      { start_date: '2024-05-01', end_date: '2025-04-30' },
    ],
  };
  assert.deepEqual(periodRanges(office, '2025-10-14', '2026-10-14'), [
    { start: '2025-10-14', end: '2026-04-30' },
    { start: '2026-05-01', end: '2026-10-14' },
  ]);
});

test('未仕訳の明細はページをたどって読む', async () => {
  const urls: string[] = [];
  const fetchImpl = async (input: string) => {
    urls.push(input);
    const page = Number(new URL(input).searchParams.get('page'));
    return new Response(JSON.stringify({
      metadata: { total_pages: 2 },
      transactions: [{ id: `t${page}`, date: '2026-10-12', content: 'x', side: 'EXPENSE', value: 1, connected_sub_account_id: 's' }],
    }), { status: 200 });
  };
  const client = createFeedClient({ officeCode: '1234-5678', accessToken: 'jwt', fetchImpl });
  const rows = await client.unjournalized('2026-07-01', '2026-10-14');
  assert.deepEqual(rows.map((row) => row.id), ['t1', 't2']);
  assert.equal(new URL(urls[0]).searchParams.get('journalizing_statuses'), 'none');
});

function fakeDeps(state: {
  ledger: FeedLedger;
  unjournalized: FeedTxn[];
  history?: PastJournal[];
  replies?: { ts: string; text: string; botId?: string }[];
  hour?: number;
  today?: string;
}) {
  const posts: { text: string; threadTs?: string }[] = [];
  const journalized: JournalizeRequest[] = [];
  const client: FeedClient = {
    async connected() {
      return [card, bank, { id: 'other', name: '楽天', serviceName: '楽天カード', accountId: 'x' }];
    },
    async unjournalized() {
      return state.unjournalized;
    },
    async journals() {
      return state.history ?? [];
    },
    async journalize(body) {
      journalized.push(body);
      return { journalId: `j-${journalized.length}` };
    },
  };
  const deps: BankFeedDeps = {
    today: state.today ?? '2026-10-14',
    hour: state.hour ?? 10,
    client: async () => client,
    readLedger: async () => state.ledger,
    writeLedger: async (ledger) => { state.ledger = ledger; },
    post: async (text, threadTs) => {
      posts.push({ text, threadTs });
      return { ok: true, ts: threadTs ? undefined : `${200 + posts.length}.0` };
    },
    replies: async () => state.replies ?? [],
    services: ['バクラク', 'GMO'],
    digestHour: 9,
    backfill: false,
  };
  return { deps, posts, journalized };
}

test('初回はいまある未仕訳を基準にし、通知しない', async () => {
  const state = { ledger: { baselineDone: false, items: [] } as FeedLedger, unjournalized: [txn('t1', 'x', 1)] };
  const { deps, posts } = fakeDeps(state);
  const run = await runBankFeed(deps);
  assert.equal(posts.length, 0);
  assert.equal(run.added, 0);
  assert.equal(state.ledger.baselineDone, true);
  assert.equal(state.ledger.items[0].status, '開始前');
});

test('新しい明細だけを1日1回まとめ、承認された番号だけ仕訳にする', async () => {
  const history = [past('2026-09-01', `${PREFIX}ANTHROPIC 100.00 USD`, comm, cardSide)];
  const state = {
    ledger: { baselineDone: true, items: [] } as FeedLedger,
    unjournalized: [
      txn('t1', `${PREFIX}ANTHROPIC 110.19 USD`, 17845),
      txn('t2', `${PREFIX}MIRO.COM 176.00 USD`, 28501, card, 'EXPENSE', '2026-10-11'),
      { ...txn('t3', '楽天', 1), connectedSubAccountId: 'other' },
    ],
    history,
    replies: [] as { ts: string; text: string }[],
    hour: 8,
  };
  const first = fakeDeps(state);
  await runBankFeed(first.deps);
  assert.equal(first.posts.length, 0, '9時前はまとめない');
  assert.equal(state.ledger.items.length, 2, '対象外の連携サービスは台帳に入れない');

  state.hour = 10;
  const second = fakeDeps(state);
  const run = await runBankFeed(second.deps);
  assert.equal(run.digestPosted, true);
  assert.match(second.posts[0].text, /1\. 10\/11 バクラク.*MIRO/);
  assert.match(second.posts[0].text, /2\. 10\/12 バクラク.*ANTHROPIC/);

  const third = fakeDeps(state);
  await runBankFeed(third.deps);
  assert.equal(third.posts.length, 0, '同じ日に二度まとめない');

  state.replies = [{ ts: '300.0', text: '登録してよい' }];
  const fourth = fakeDeps(state);
  const registered = await runBankFeed(fourth.deps);
  assert.equal(registered.registered, 1, '案の無い明細は登録しない');
  assert.equal(fourth.journalized[0].transaction_id, 't1');
  assert.equal(fourth.journalized[0].account_id, 'acc-comm%3D');
  assert.equal(fourth.posts[0].threadTs, '201.0');
  assert.match(fourth.posts[0].text, /MFに登録しました：2（1件）/);
  assert.equal(state.ledger.items.find((i) => i.txnId === 't1')?.status, '登録済み');

  const fifth = fakeDeps(state);
  await runBankFeed(fifth.deps);
  assert.equal(fifth.journalized.length, 0, '同じ返信で二度登録しない');
});

test('MFの画面で仕訳された明細は一覧から外し、承認されていても登録しない', async () => {
  const state = {
    ledger: { baselineDone: true, lastDigestDate: '2026-10-14', items: [{ ...item(1), txnId: 't1' }] } as FeedLedger,
    unjournalized: [] as FeedTxn[],
    replies: [{ ts: '300.0', text: '登録してよい' }],
  };
  const { deps, journalized } = fakeDeps(state);
  await runBankFeed(deps);
  assert.equal(journalized.length, 0);
  assert.equal(state.ledger.items[0].status, 'MFで処理済み');
});

test('同じ取引内容の前例が2件以上あり9割以上が同じ科目のときだけ、これまでと同じ取引とみなす', () => {
  const rule = { minCount: 2, minRatio: 0.9 };
  const p = (votes: number, total: number, basis: '同じ取引内容' | '同じ取引先' = '同じ取引内容') =>
    ({ counter: comm, votes, total, basis });
  assert.equal(isRoutine(p(2, 2), rule), true);
  assert.equal(isRoutine(p(279, 280), rule), true);
  assert.equal(isRoutine(p(1, 1), rule), false, '前例1件');
  assert.equal(isRoutine(p(9, 11), rule), false, '科目がぶれている');
  assert.equal(isRoutine(p(31, 31, '同じ取引先'), rule), false, '取引内容が違う');
  assert.equal(isRoutine(undefined, rule), false);
});

test('これまでと同じ取引は確認なしで登録してまとめで報告し、違う取引だけ番号を付けて確認する', async () => {
  const history = [
    past('2026-09-01', `${PREFIX}ANTHROPIC 100.00 USD`, comm, cardSide),
    past('2026-09-02', `${PREFIX}ANTHROPIC 90.00 USD`, comm, cardSide),
    past('2026-09-03', `${PREFIX}SUPABASE 10.00 USD`, comm, cardSide),
  ];
  const state = {
    ledger: { baselineDone: true, items: [] } as FeedLedger,
    unjournalized: [txn('t1', `${PREFIX}ANTHROPIC 110.19 USD`, 17845), txn('t2', `${PREFIX}SUPABASE 67.79 USD`, 10980)],
    history,
    replies: [] as { ts: string; text: string }[],
  };
  const { deps, posts, journalized } = fakeDeps(state);
  deps.routine = { minCount: 2, minRatio: 0.9 };
  const run = await runBankFeed(deps);
  assert.equal(run.autoRegistered, 1);
  assert.equal(journalized.length, 1);
  assert.equal(journalized[0].transaction_id, 't1');
  assert.match(posts[0].text, /確認なしでMFに登録しました（1件・計 17,845円）/);
  assert.match(posts[0].text, /A1\. 10\/12 バクラク.*ANTHROPIC.*→ 通信費/);
  assert.match(posts[0].text, /1\. 10\/12 バクラク.*SUPABASE/);
  const auto = state.ledger.items.find((i) => i.txnId === 't1')!;
  assert.equal(auto.status, '登録済み');
  assert.equal(auto.reportedTs, '201.0');
  assert.equal(auto.autoNo, 1);
  assert.equal(auto.no, undefined);

  state.replies = [{ ts: '300.0', text: '登録してよい' }];
  const next = fakeDeps(state);
  next.deps.routine = deps.routine;
  await runBankFeed(next.deps);
  assert.deepEqual(next.journalized.map((j) => j.transaction_id), ['t2'], '自動登録済みは承認で登録し直さない');
});

test('確認なしの登録に失敗したら、理由を添えて確認に回す', async () => {
  const history = [
    past('2026-09-01', `${PREFIX}ANTHROPIC 100.00 USD`, comm, cardSide),
    past('2026-09-02', `${PREFIX}ANTHROPIC 90.00 USD`, comm, cardSide),
  ];
  const state = { ledger: { baselineDone: true, items: [] } as FeedLedger, unjournalized: [txn('t1', `${PREFIX}ANTHROPIC 1.00 USD`, 100)], history };
  const { deps, posts } = fakeDeps(state);
  deps.routine = { minCount: 2, minRatio: 0.9 };
  const real = await deps.client();
  deps.client = async () => ({ ...real!, journalize: async () => { throw new Error('MFがエラーを返しました (400)'); } });
  const run = await runBankFeed(deps);
  assert.equal(run.autoRegistered, 0);
  assert.equal(state.ledger.items[0].status, '確認待ち');
  assert.match(posts[0].text, /1\. 10\/12.*\n.*自動登録できませんでした：MFがエラーを返しました \(400\)/);
});

test('仕訳化に失敗したら理由をスレッドに返し、自動では再送しない', async () => {
  const state = {
    ledger: { baselineDone: true, lastDigestDate: '2026-10-14', items: [{ ...item(1), txnId: 't1' }] } as FeedLedger,
    unjournalized: [txn('t1', '明細1', 1000)],
    replies: [{ ts: '300.0', text: '登録してよい 1' }],
  };
  const { deps, posts } = fakeDeps(state);
  deps.client = async () => ({
    connected: async () => [card],
    unjournalized: async () => state.unjournalized,
    journals: async () => [],
    journalize: async () => { throw new Error('MFがエラーを返しました (400)'); },
  });
  const run = await runBankFeed(deps);
  assert.equal(run.failed, 1);
  assert.match(posts[0].text, /1番は登録できませんでした：MFがエラーを返しました \(400\)/);
  assert.equal(state.ledger.items[0].status, '登録失敗');
});
