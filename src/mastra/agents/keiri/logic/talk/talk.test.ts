import assert from 'node:assert/strict';
import test from 'node:test';
import { runTalkOnce, type MfContext, type TalkDeps, type TalkState } from '../../runners/keiri-talk.js';
import type { FeedItem, FeedLedger } from '../feed/ledger.js';
import type { JournalizeRequest } from '../feed/mf-feed.js';
import type { FeedRule } from '../feed/rules.js';
import type { JournalPoster, LedgerItem } from '../intake/confirm.js';
import type { Change, Interpretation } from './interpret.js';
import { editJournal, updateBody, type JournalEditor } from './journal-edit.js';
import type { Master } from './master.js';
import { buildPatch, unqualifiedKind } from './patch.js';

const master: Master = {
  accounts: [
    { id: 'acc-comm', name: '通信費', kana: 'つうしんひ', taxId: 'tax-10', subs: [] },
    { id: 'acc-fee', name: '支払手数料', kana: 'しはらいてすうりょう', taxId: 'tax-10', subs: [] },
    { id: 'acc-rd', name: '研究開発費', taxId: 'tax-10', subs: [] },
    { id: 'acc-ar', name: '売掛金', taxId: 'tax-out', subs: [{ id: 'ar-x', name: '株式会社エックス' }] },
  ],
  taxes: [
    { id: 'tax-10', name: '課税仕入 10%', short: '課仕 10%' },
    { id: 'tax-out', name: '対象外' },
  ],
};

function change(partial: Partial<Change>): Change {
  return { target: '1', account: null, sub_account: null, tax: null, invoice: null, remark: null, then: 'なし', remember: false, ...partial };
}

test('科目と税区分はMFにある名前だけをIDにし、科目だけ変えたら税区分はその科目の既定にする', () => {
  const a = buildPatch(master, change({ account: '支払手数料' }), '2026-10-12', 'acc-comm');
  assert.deepEqual(a.errors, []);
  assert.equal(a.patch.accountId, 'acc-fee');
  assert.equal(a.patch.taxId, 'tax-10');
  assert.equal(a.patch.subAccountId, null);

  const b = buildPatch(master, change({ tax: '課仕10%' }), '2026-10-12', 'acc-comm');
  assert.equal(b.patch.taxId, 'tax-10');
  assert.equal(b.patch.accountId, undefined);

  const c = buildPatch(master, change({ account: '手数料' }), '2026-10-12');
  assert.match(c.errors[0], /勘定科目「手数料」はMFにありません。近いもの：支払手数料/);

  const d = buildPatch(master, change({ account: '売掛金', sub_account: 'エックス' }), '2026-10-12');
  assert.equal(d.patch.subAccountId, 'ar-x');
});

test('適格でない仕入は、取引日で控除の割合を変える', () => {
  assert.equal(unqualifiedKind('2026-09-30'), 'INVOICE_KIND_UNQUALIFIED_80');
  assert.equal(unqualifiedKind('2026-10-01'), 'INVOICE_KIND_UNQUALIFIED_50');
  assert.equal(unqualifiedKind('2029-10-01'), 'INVOICE_KIND_UNQUALIFIED');
});

const journal = {
  id: 'j1',
  transaction_date: '2026-10-12',
  journal_type: 'journal_entry',
  memo: '',
  tags: [],
  branches: [{
    remark: 'ANTHROPIC',
    debitor: { account_id: 'acc-comm', tax_id: 'tax-10', invoice_kind: 'INVOICE_KIND_QUALIFIED', value: 16223, tax_value: 1622 },
    creditor: { account_id: 'acc-card', sub_account_id: 'sub-bk', tax_id: 'tax-out', invoice_kind: 'INVOICE_KIND_NOT_TARGET', value: 17845, tax_value: 0 },
  }],
};

test('仕訳の更新は片側だけ差し替え、もう片側と取引日・金額（税込）はそのまま送る', () => {
  const body = updateBody(journal, 'debitor', { accountId: 'acc-rd' }) as { journal: { branches: Array<Record<string, Record<string, unknown>>>; transaction_date: string } };
  const branch = body.journal.branches[0];
  assert.equal(body.journal.transaction_date, '2026-10-12');
  assert.equal(branch.debitor.account_id, 'acc-rd');
  assert.equal(branch.debitor.value, 17845);
  assert.equal(branch.creditor.account_id, 'acc-card');
  assert.equal(branch.creditor.sub_account_id, 'sub-bk');
  assert.equal(branch.creditor.value, 17845);
});

test('更新後に金額が変わっていたら知らせる', async () => {
  let current = structuredClone(journal);
  const editor: JournalEditor = {
    get: async () => structuredClone(current),
    put: async () => { current = { ...current, branches: [{ ...current.branches[0], debitor: { ...current.branches[0].debitor, value: 16000 } }] }; },
  };
  await assert.rejects(editJournal(editor, 'j1', 'debitor', { accountId: 'acc-rd' }), /金額が 17845円 から 17622円 に変わりました/);
});

const counter = { accountId: 'acc-comm', accountName: '通信費', taxId: 'tax-10', taxName: '課税仕入 10%', invoiceKind: 'INVOICE_KIND_QUALIFIED' };

function feedItem(partial: Partial<FeedItem>): FeedItem {
  return {
    txnId: 't1', date: '2026-10-12', content: 'Corp_X_ANTHROPIC 110.19 USD', side: 'EXPENSE', value: 17845, source: 'バクラク',
    status: '確認待ち', proposal: { counter, votes: 1, total: 1, basis: '同じ取引内容' }, no: 1, digestTs: '100.0', subAccountId: 'sub-card',
    ...partial,
  };
}

function harness(args: {
  feed?: FeedItem[];
  intake?: LedgerItem[];
  replies: Record<string, { ts: string; text: string; botId?: string }[]>;
  read?: (message: string) => Interpretation;
  state?: Partial<TalkState>;
}) {
  const store = {
    feed: { baselineDone: true, items: args.feed ?? [] } as FeedLedger,
    intake: args.intake ?? [],
    state: { started: true, handled: {}, pending: {}, ...args.state } as TalkState,
    rules: [] as FeedRule[],
  };
  const posts: { text: string; threadTs: string }[] = [];
  const journalized: JournalizeRequest[] = [];
  const puts: unknown[] = [];
  const committed: LedgerItem[] = [];
  let current = structuredClone(journal);
  const poster: JournalPoster = {
    find: async () => null,
    postJournal: async (item) => { committed.push(item); return { journalId: 'ij-1' }; },
    attachVoucher: async () => {},
  };
  const ctx: MfContext = {
    master,
    feed: {
      connected: async () => [],
      unjournalized: async () => [],
      journals: async () => [],
      journalize: async (body) => { journalized.push(body); return { journalId: 'new-j' }; },
    },
    editor: {
      get: async () => structuredClone(current),
      put: async (_id, body) => {
        puts.push(body);
        const b = (body as { journal: { branches: Array<{ debitor: { account_id: string } }> } }).journal.branches[0];
        current = { ...current, branches: [{ ...current.branches[0], debitor: { ...current.branches[0].debitor, account_id: b.debitor.account_id } }] };
      },
    },
    intakePoster: async () => poster,
  };
  const threads = Object.keys(args.replies);
  const deps: TalkDeps = {
    nowIso: '2026-10-14T05:00:00Z',
    channelMessages: async () => threads.map((ts) => ({ ts, latestReply: args.replies[ts].at(-1)?.ts })),
    replies: async (ts) => args.replies[ts] ?? [],
    post: async (text, threadTs) => { posts.push({ text, threadTs }); return { ok: true }; },
    readFeed: async () => structuredClone(store.feed),
    writeFeed: async (l) => { store.feed = l; },
    readIntake: async () => structuredClone(store.intake),
    writeIntake: async (i) => { store.intake = i; },
    readState: async () => structuredClone(store.state),
    writeState: async (st) => { store.state = st; },
    readRules: async () => store.rules,
    writeRules: async (r) => { store.rules = r; },
    mf: async () => ctx,
    interpreter: args.read ? () => async ({ message }) => args.read!(message) : undefined,
  };
  return { deps, store, posts, journalized, puts, committed };
}

test('初めて動いたときは、それまでの返信を処理済みとして何もしない', async () => {
  const h = harness({ feed: [feedItem({})], replies: { '100.0': [{ ts: '150.0', text: '登録してよい' }] }, state: { started: false } });
  const run = await runTalkOnce(h.deps);
  assert.equal(run.handled, 0);
  assert.equal(h.journalized.length, 0);
  assert.equal(h.store.state.handled['100.0'], '150.0');
});

test('自由文で登録前の明細の科目を直し、そのまま登録する。今後もならルールを残す', async () => {
  const h = harness({
    feed: [feedItem({})],
    replies: { '100.0': [{ ts: '200.0', text: '1は支払手数料で登録して。今後も' }] },
    read: () => ({ kind: '指示', changes: [change({ target: '1', account: '支払手数料', then: '登録', remember: true })], question: null }),
  });
  await runTalkOnce(h.deps);
  assert.equal(h.journalized[0].account_id, 'acc-fee');
  assert.equal(h.journalized[0].transaction_id, 't1');
  assert.equal(h.store.feed.items[0].status, '登録済み');
  assert.equal(h.store.rules[0].counter.accountName, '支払手数料');
  assert.match(h.posts[0].text, /1：科目 支払手数料・税区分 課税仕入 10% に直しました/);
  assert.match(h.posts[0].text, /今後、同じ取引内容は 支払手数料 で確認なしに登録します/);
  assert.match(h.posts[0].text, /1：MFに登録しました/);
  assert.equal(h.store.state.handled['100.0'], '200.0');
});

test('登録済みの仕訳は差分を見せて「はい」まで書き換えず、「はい」で直す', async () => {
  const h = harness({
    feed: [feedItem({ status: '登録済み', auto: true, autoNo: 3, no: undefined, digestTs: undefined, reportedTs: '100.0', journalId: 'j1' })],
    replies: { '100.0': [{ ts: '200.0', text: 'A3は研究開発費に' }] },
    read: () => ({ kind: '指示', changes: [change({ target: 'A3', account: '研究開発費' })], question: null }),
  });
  await runTalkOnce(h.deps);
  assert.equal(h.puts.length, 0);
  assert.match(h.posts[0].text, /・A3：通信費（課税仕入 10%・適格） → 科目 研究開発費/);
  assert.match(h.posts[0].text, /「はい」/);

  h.deps.replies = async () => [{ ts: '200.0', text: 'A3は研究開発費に' }, { ts: '210.0', text: 'はい' }];
  h.deps.channelMessages = async () => [{ ts: '100.0', latestReply: '210.0' }];
  await runTalkOnce(h.deps);
  assert.equal(h.puts.length, 1);
  assert.match(h.posts[1].text, /A3：MFの仕訳を直しました/);
  assert.equal(h.store.feed.items[0].proposal?.counter.accountName, '研究開発費');
  assert.deepEqual(h.store.state.pending, {});
});

test('「取消」で確認待ちの修正をやめる', async () => {
  const h = harness({
    feed: [feedItem({ status: '登録済み', journalId: 'j1' })],
    replies: { '100.0': [{ ts: '210.0', text: '取消' }] },
    state: { pending: { '100.0': [{ source: 'feed', key: 't1', label: '1', journalId: 'j1', side: 'debitor', patch: { accountId: 'acc-rd' }, remember: false }] } },
  });
  await runTalkOnce(h.deps);
  assert.equal(h.puts.length, 0);
  assert.match(h.posts[0].text, /取り消しました/);
});

test('MFに無い科目は使わず、近い候補を返す', async () => {
  const h = harness({
    feed: [feedItem({})],
    replies: { '100.0': [{ ts: '200.0', text: '1は手数料で登録' }] },
    read: () => ({ kind: '指示', changes: [change({ account: '手数料', then: '登録' })], question: null }),
  });
  await runTalkOnce(h.deps);
  assert.equal(h.journalized.length, 0);
  assert.match(h.posts[0].text, /近いもの：支払手数料/);
});

test('APIキーが無いときは、決まった返事だけ読み、自由文にはその旨を返す', async () => {
  const h = harness({
    feed: [feedItem({}), feedItem({ txnId: 't2', no: 2 })],
    replies: { '100.0': [{ ts: '200.0', text: '1は支払手数料で' }, { ts: '201.0', text: '登録してよい 2' }] },
  });
  await runTalkOnce(h.deps);
  assert.match(h.posts[0].text, /ClaudeのAPIキー/);
  assert.deepEqual(h.journalized.map((j) => j.transaction_id), ['t2']);
  assert.match(h.posts[1].text, /MFに登録しました：2（1件）/);
});

test('受領請求書の借方を直して登録する', async () => {
  const intake: LedgerItem = {
    key: 'vendor_invoice_email|m1', channel: '受領請求書', status: '確認待ち', fingerprint: 'fp', text: '📒 経理AG 仕訳の確認', slackTs: '300.0',
    mf: {
      transactionDate: '2026-09-30', remark: '9月分',
      debit: { accountId: 'acc-comm', taxId: 'tax-10', amount: 11000, invoiceKind: 'INVOICE_KIND_QUALIFIED' },
      credit: { accountId: 'acc-unpaid', taxId: 'tax-out', amount: 11000, invoiceKind: 'INVOICE_KIND_NOT_TARGET' },
    },
  };
  const h = harness({
    intake: [intake],
    replies: { '300.0': [{ ts: '400.0', text: '支払手数料、非適格で登録して' }] },
    read: () => ({ kind: '指示', changes: [change({ target: '1', account: '支払手数料', invoice: '非適格', then: '登録' })], question: null }),
  });
  await runTalkOnce(h.deps);
  assert.equal(h.committed[0].mf?.debit.accountId, 'acc-fee');
  assert.equal(h.committed[0].mf?.debit.invoiceKind, 'INVOICE_KIND_UNQUALIFIED_80');
  assert.equal(h.store.intake[0].status, '登録済み');
  assert.match(h.posts[0].text, /MFに登録しました/);
});
