// 仕訳確認スレッドの会話。新しい返信だけを読み、決まった返事はコードで、自由文は Claude で読み取る。
// 登録前の明細はその場で直す。登録済みの仕訳は差分を見せ、「はい」を待ってから MF を書き換える。

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { env } from '../../../shared/env.js';
import { listChannelMessages, listThreadReplies, postMessage } from '../../../shared/slack/client.js';
import { REVIEW_NOTIFY } from '../config/notify.js';
import {
  applyFeedReplies,
  counterLabel,
  isOpen,
  parseFeedReply,
  resultText,
  type FeedItem,
  type FeedLedger,
} from '../logic/feed/ledger.js';
import { createFeedClient, journalizeRequest, type FeedClient } from '../logic/feed/mf-feed.js';
import { upsertRule, type FeedRule } from '../logic/feed/rules.js';
import type { BranchSide } from '../logic/feed/suggest.js';
import {
  applyReply,
  commitApproved,
  planRegistration,
  type JournalPoster,
  type LedgerItem,
} from '../logic/intake/confirm.js';
import { exchangeApiKey } from '../logic/intake/mf-client.js';
import type { MfInvoiceKind } from '../logic/intake/mf-journal.js';
import { createInterpreter, talkEnabled, type Change, type Interpreter } from '../logic/talk/interpret.js';
import { createJournalEditor, editJournal, type JournalEditor, type SideKey } from '../logic/talk/journal-edit.js';
import { accountName, loadMaster, type Master } from '../logic/talk/master.js';
import { buildPatch, describePatch, isEmptyPatch, type CounterPatch } from '../logic/talk/patch.js';
import { readLedgerFile, writeLedgerFile } from './bank-feed.js';
import { connectPoster, INTAKE_LEDGER } from './journal-intake.js';

const STATE = resolve('.data/keiri-talk.json');
const RULES = resolve('.data/keiri-rules.json');

export type PendingEdit = {
  source: 'feed' | 'intake';
  key: string;
  label: string;
  journalId: string;
  side: SideKey;
  patch: CounterPatch;
  remember: boolean;
};

export type TalkState = {
  started: boolean;
  handled: Record<string, string>;
  pending: Record<string, PendingEdit[]>;
  feedRunDate?: string;
};

export type MfContext = {
  feed: FeedClient;
  editor: JournalEditor;
  master: Master;
  intakePoster: (items: LedgerItem[]) => Promise<JournalPoster | undefined>;
};

export type TalkDeps = {
  nowIso: string;
  channelMessages: (oldest: string) => Promise<{ ts: string; latestReply?: string }[]>;
  replies: (threadTs: string) => Promise<{ ts: string; text: string; botId?: string }[]>;
  post: (text: string, threadTs: string) => Promise<{ ok: boolean }>;
  readFeed: () => Promise<FeedLedger>;
  writeFeed: (ledger: FeedLedger) => Promise<void>;
  readIntake: () => Promise<LedgerItem[]>;
  writeIntake: (items: LedgerItem[]) => Promise<void>;
  readState: () => Promise<TalkState>;
  writeState: (state: TalkState) => Promise<void>;
  readRules: () => Promise<FeedRule[]>;
  writeRules: (rules: FeedRule[]) => Promise<void>;
  mf: () => Promise<MfContext | undefined>;
  interpreter?: (master: Master) => Interpreter;
  lookbackDays?: number;
};

type Session = {
  feed: FeedLedger;
  intake: LedgerItem[];
  rules: FeedRule[];
  state: TalkState;
  deps: TalkDeps;
  ctx: () => Promise<MfContext | undefined>;
};

type Target =
  | { kind: 'feed'; label: string; summary: string; item: FeedItem }
  | { kind: 'intake'; label: string; summary: string; item: LedgerItem };

const CONFIRM = /^(はい|ok|お願いします|それで(お願いします)?|了解)[。!！]?$/i;
const CANCEL = /^(取消|取り消し|やめる|やめて|キャンセル)[。!！]?$/;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '理由不明';
}

function normLabel(label: string): string {
  return label.normalize('NFKC').toUpperCase().replace(/番|\s/g, '');
}

function feedTargets(items: FeedItem[], threadTs: string): Target[] {
  const summary = (item: FeedItem) =>
    `${item.date} ${item.source} ${item.content} ${item.value.toLocaleString('ja-JP')}円 ${item.side === 'EXPENSE' ? '出金' : '入金'}`
    + ` / いま：${counterLabel(item) || '案なし'} / 状態：${item.status}`;
  return items.flatMap((item): Target[] => {
    if (item.digestTs === threadTs && item.no) return [{ kind: 'feed', label: String(item.no), summary: summary(item), item }];
    if (item.reportedTs === threadTs && item.autoNo) return [{ kind: 'feed', label: `A${item.autoNo}`, summary: summary(item), item }];
    return [];
  });
}

function intakeTargets(items: LedgerItem[], threadTs: string): Target[] {
  return items
    .filter((item) => item.slackTs === threadTs)
    .map((item) => ({ kind: 'intake' as const, label: '1', summary: `${item.text.split('\n').slice(0, 8).join(' / ')} / 状態：${item.status}`, item }));
}

export function mergeCounter(counter: BranchSide | undefined, patch: CounterPatch): BranchSide {
  const base: BranchSide = counter ?? { accountId: patch.accountId ?? '', accountName: patch.accountName ?? '' };
  const accountChanged = !!patch.accountId && patch.accountId !== base.accountId;
  const clearSub = patch.subAccountId === null;
  return {
    ...base,
    accountId: patch.accountId ?? base.accountId,
    accountName: patch.accountName ?? base.accountName,
    subAccountId: clearSub ? undefined : patch.subAccountId ?? base.subAccountId,
    subAccountName: clearSub ? undefined : patch.subAccountName ?? base.subAccountName,
    taxId: patch.taxId ?? base.taxId,
    taxName: patch.taxName ?? base.taxName,
    invoiceKind: patch.invoiceKind ?? base.invoiceKind,
    tradePartnerCode: accountChanged ? undefined : base.tradePartnerCode,
  };
}

function rememberRule(s: Session, item: FeedItem, counter: BranchSide, lines: string[]): void {
  if (!item.subAccountId) {
    lines.push('この明細は口座の情報が台帳に無いため、「今後も」は覚えられませんでした');
    return;
  }
  s.rules = upsertRule(s.rules, { subAccountId: item.subAccountId, side: item.side, content: item.content, counter, createdAt: s.deps.nowIso });
  lines.push(`今後、同じ取引内容は ${counter.accountName} で確認なしに登録します`);
}

async function registerFeed(s: Session, item: FeedItem, label: string, lines: string[]): Promise<void> {
  const ctx = await s.ctx();
  if (!ctx || !item.proposal) {
    lines.push(`${label}：MFに接続できないため、登録していません`);
    return;
  }
  try {
    const created = await ctx.feed.journalize(journalizeRequest(item.txnId, item.proposal.counter, item.remark ?? item.content));
    Object.assign(item, { status: '登録済み', approved: false, journalId: created.journalId, error: undefined });
    lines.push(`${label}：MFに登録しました`);
  } catch (error) {
    Object.assign(item, { status: '登録失敗', approved: false, error: errorText(error) });
    lines.push(`${label}：登録できませんでした：${errorText(error)}`);
  }
}

async function applyFeedChange(s: Session, target: Extract<Target, { kind: 'feed' }>, change: Change, lines: string[], queued: PendingEdit[]): Promise<void> {
  const { item, label } = target;
  const ctx = await s.ctx();
  if (!ctx) {
    lines.push(`${label}：MFに接続できません`);
    return;
  }
  const counter = item.proposal?.counter;
  const { patch, errors } = buildPatch(ctx.master, change, item.date, counter?.accountId);
  lines.push(...errors.map((error) => `${label}：${error}`));
  if (errors.length > 0) return;

  if (item.status === '登録済み') {
    if (!item.journalId) lines.push(`${label}：MFの仕訳IDが分からないため、MFの画面で直してください`);
    else if (isEmptyPatch(patch) && !change.remember) lines.push(`${label}：直す内容を読み取れませんでした`);
    else if (isEmptyPatch(patch)) rememberRule(s, item, counter!, lines);
    else queued.push({ source: 'feed', key: item.txnId, label, journalId: item.journalId, side: item.side === 'EXPENSE' ? 'debitor' : 'creditor', patch, remember: change.remember });
    return;
  }
  if (!isOpen(item)) {
    lines.push(`${label}：いまは「${item.status}」のため、ここでは直せません。MFの画面で確認してください`);
    return;
  }
  let next = counter;
  if (!isEmptyPatch(patch)) {
    if (!counter && !patch.accountId) {
      lines.push(`${label}：勘定科目を指定してください`);
      return;
    }
    next = mergeCounter(counter, patch);
    item.proposal = { counter: next, votes: 1, total: 1, basis: 'Slackの指示' };
    if (patch.remark) item.remark = patch.remark;
    item.status = '確認待ち';
    item.error = undefined;
    lines.push(`${label}：${describePatch(patch)} に直しました`);
  }
  if (change.remember && next) rememberRule(s, item, next, lines);
  if (change.then === '保留') {
    Object.assign(item, { status: '保留', approved: false });
    lines.push(`${label}：保留にしました`);
  } else if (change.then === '登録') {
    if (!item.proposal) lines.push(`${label}：仕訳案が無いため登録できません。科目を指定してください`);
    else await registerFeed(s, item, label, lines);
  }
}

function intakeFingerprint(item: LedgerItem): string {
  const d = item.mf!;
  const base = item.fingerprint.split('|edit:')[0];
  return `${base}|edit:${d.debit.accountId},${d.debit.taxId},${d.debit.invoiceKind},${d.debit.subAccountId ?? ''},${d.remark}`;
}

async function registerIntake(s: Session, item: LedgerItem, lines: string[]): Promise<void> {
  const ctx = await s.ctx();
  const poster = ctx ? await ctx.intakePoster(s.intake) : undefined;
  if (!poster) {
    lines.push('MFに接続できないため、登録していません');
    return;
  }
  const next = await commitApproved(item, poster);
  Object.assign(item, next);
  lines.push(next.status === '登録済み'
    ? `MFに登録しました${next.voucherAttached ? '（証憑も付けました）' : ''}`
    : `登録できませんでした（${next.status}）。MFの画面で確認してください`);
}

async function applyIntakeChange(s: Session, target: Extract<Target, { kind: 'intake' }>, change: Change, lines: string[], queued: PendingEdit[]): Promise<void> {
  const { item } = target;
  const ctx = await s.ctx();
  if (!ctx) {
    lines.push('MFに接続できません');
    return;
  }
  const draft = item.mf;
  if (!draft) {
    lines.push('この明細は日付・金額・科目が揃っていないため、ここでは直せません。MFの画面で登録してください');
    return;
  }
  const { patch, errors } = buildPatch(ctx.master, change, draft.transactionDate, draft.debit.accountId);
  lines.push(...errors);
  if (errors.length > 0) return;
  if (change.remember) lines.push('受領請求書・立替の「今後も」はまだ覚えられません。今回の分だけ扱います');

  if (item.status === '登録済み') {
    if (!item.journalId) lines.push('MFの仕訳IDが分からないため、MFの画面で直してください');
    else if (!isEmptyPatch(patch)) queued.push({ source: 'intake', key: item.key, label: 'この仕訳', journalId: item.journalId, side: 'debitor', patch, remember: false });
    return;
  }
  if (item.status === '見送り' || item.status === 'リンクのみ') {
    lines.push(`いまは「${item.status}」のため、ここでは直せません`);
    return;
  }
  if (!isEmptyPatch(patch)) {
    draft.debit = {
      ...draft.debit,
      accountId: patch.accountId ?? draft.debit.accountId,
      taxId: patch.taxId ?? draft.debit.taxId,
      invoiceKind: (patch.invoiceKind as MfInvoiceKind | undefined) ?? draft.debit.invoiceKind,
      subAccountId: patch.subAccountId === null ? undefined : patch.subAccountId ?? draft.debit.subAccountId,
    };
    if (patch.remark) draft.remark = patch.remark;
    item.fingerprint = intakeFingerprint(item);
    item.approvedFingerprint = undefined;
    item.status = '確認待ち';
    lines.push(`借方を ${describePatch(patch)} に直しました`);
  }
  if (change.then === '保留') {
    Object.assign(item, { status: '保留', approvedFingerprint: undefined });
    lines.push('保留にしました');
  } else if (change.then === '登録') {
    item.approvedFingerprint = item.fingerprint;
    await registerIntake(s, item, lines);
  }
}

async function confirmPending(s: Session, threadTs: string): Promise<string | undefined> {
  const edits = s.state.pending[threadTs];
  if (!edits?.length) return undefined;
  const ctx = await s.ctx();
  if (!ctx) return 'MFに接続できないため、まだ直していません。少ししてからもう一度「はい」と返信してください';
  const lines: string[] = [];
  for (const edit of edits) {
    try {
      await editJournal(ctx.editor, edit.journalId, edit.side, {
        accountId: edit.patch.accountId,
        subAccountId: edit.patch.subAccountId,
        taxId: edit.patch.taxId,
        invoiceKind: edit.patch.invoiceKind,
        remark: edit.patch.remark,
      });
      if (edit.source === 'feed') {
        const item = s.feed.items.find((i) => i.txnId === edit.key);
        if (item) {
          const counter = mergeCounter(item.proposal?.counter, edit.patch);
          item.proposal = { counter, votes: 1, total: 1, basis: 'Slackの指示' };
          if (edit.remember) rememberRule(s, item, counter, lines);
        }
      } else {
        const item = s.intake.find((i) => i.key === edit.key);
        if (item?.mf) {
          item.mf.debit = {
            ...item.mf.debit,
            accountId: edit.patch.accountId ?? item.mf.debit.accountId,
            taxId: edit.patch.taxId ?? item.mf.debit.taxId,
            invoiceKind: (edit.patch.invoiceKind as MfInvoiceKind | undefined) ?? item.mf.debit.invoiceKind,
            subAccountId: edit.patch.subAccountId === null ? undefined : edit.patch.subAccountId ?? item.mf.debit.subAccountId,
          };
        }
      }
      lines.push(`${edit.label}：MFの仕訳を直しました`);
    } catch (error) {
      lines.push(`${edit.label}：直せませんでした：${errorText(error)}`);
    }
  }
  delete s.state.pending[threadTs];
  return lines.join('\n');
}

function cancelPending(s: Session, threadTs: string): string | undefined {
  if (!s.state.pending[threadTs]?.length) return undefined;
  delete s.state.pending[threadTs];
  return '取り消しました。MFの仕訳は変えていません';
}

async function feedFixed(s: Session, threadTs: string, reply: { ts: string; text: string }): Promise<string | undefined> {
  const applied = applyFeedReplies(s.feed.items, threadTs, [reply]);
  s.feed.items = applied.items;
  const lines = [...applied.notes];
  const done: FeedItem[] = [];
  const failed: FeedItem[] = [];
  for (const item of s.feed.items) {
    if (item.digestTs !== threadTs || !item.approved || item.status !== '確認待ち' || !item.proposal) continue;
    await registerFeed(s, item, String(item.no), []);
    ((item.status as FeedItem['status']) === '登録済み' ? done : failed).push(item);
  }
  const result = resultText(done, failed);
  if (result) lines.push(result);
  const held = s.feed.items.filter((item) => item.digestTs === threadTs && item.status === '保留' && parseFeedReply(reply.text)?.kind === '保留');
  if (held.length && !result) lines.push(`保留にしました：${held.map((item) => item.no).join(', ')}`);
  return lines.join('\n') || undefined;
}

async function intakeFixed(s: Session, threadTs: string, text: string): Promise<string | undefined> {
  const item = s.intake.find((i) => i.slackTs === threadTs);
  if (!item) return undefined;
  const next = applyReply(item, text);
  Object.assign(item, next);
  if (next.status === '保留') return '保留にしました';
  const plan = planRegistration(next);
  if (plan.type === '止める') return plan.reason;
  if (plan.type === 'スキップ') return undefined;
  if (plan.type === '仕訳を登録' && !next.mf) return '科目IDが揃っていないため、MFには送っていません。科目を指定してください';
  const lines: string[] = [];
  await registerIntake(s, item, lines);
  return lines.join('\n');
}

async function handleReply(s: Session, kind: 'feed' | 'intake', threadTs: string, reply: { ts: string; text: string }): Promise<string | undefined> {
  const first = (reply.text.trim().split('\n')[0] ?? '').normalize('NFKC').trim();
  if (CONFIRM.test(first)) return confirmPending(s, threadTs);
  if (CANCEL.test(first)) return cancelPending(s, threadTs);
  if (kind === 'feed' && parseFeedReply(reply.text)) return feedFixed(s, threadTs, reply);
  if (kind === 'intake' && (first === '登録してよい' || first === '保留')) return intakeFixed(s, threadTs, reply.text);

  if (!s.deps.interpreter) {
    return '科目などを直す指示を読むには、ClaudeのAPIキー（ANTHROPIC_API_KEY）が必要です。いまは「登録してよい」「保留」だけ読めます';
  }
  const ctx = await s.ctx();
  if (!ctx) return 'MFに接続できません（MF_API_KEY・MF_OFFICE_CODE）';
  const targets = kind === 'feed' ? feedTargets(s.feed.items, threadTs) : intakeTargets(s.intake, threadTs);
  if (targets.length === 0) return undefined;
  const read = await s.deps.interpreter(ctx.master)({
    targets: targets.map((t) => ({ label: t.label, summary: t.summary })),
    message: reply.text,
  });
  if (read.kind === '確認') return confirmPending(s, threadTs);
  if (read.kind === '取消') return cancelPending(s, threadTs);
  if (read.kind === '不明' || read.changes.length === 0) return read.question ?? undefined;

  const lines: string[] = [];
  const queued: PendingEdit[] = [];
  for (const change of read.changes) {
    const target = targets.find((t) => normLabel(t.label) === normLabel(change.target))
      ?? (targets.length === 1 ? targets[0] : undefined);
    if (!target) {
      lines.push(`${change.target}番が見つかりません`);
      continue;
    }
    if (target.kind === 'feed') await applyFeedChange(s, target, change, lines, queued);
    else await applyIntakeChange(s, target, change, lines, queued);
  }
  if (queued.length > 0) {
    s.state.pending[threadTs] = [...(s.state.pending[threadTs] ?? []), ...queued];
    lines.push('', '次のとおりMFの仕訳を直します。よければ「はい」、やめるなら「取消」と返信してください。');
    for (const edit of queued) {
      const from = edit.source === 'feed'
        ? counterLabel(s.feed.items.find((i) => i.txnId === edit.key)!)
        : accountName(ctx.master, s.intake.find((i) => i.key === edit.key)?.mf?.debit.accountId) ?? '';
      lines.push(`・${edit.label}：${from} → ${describePatch(edit.patch)}${edit.remember ? '（今後も）' : ''}`);
    }
  }
  if (lines.length === 0 && read.question) lines.push(read.question);
  return lines.join('\n') || undefined;
}

export type TalkRun = { handled: number; notes: string[] };

export async function runTalkOnce(deps: TalkDeps): Promise<TalkRun> {
  const notes: string[] = [];
  const state = await deps.readState();
  let context: MfContext | undefined | null = null;
  const s: Session = {
    feed: await deps.readFeed(),
    intake: await deps.readIntake(),
    rules: await deps.readRules(),
    state,
    deps,
    ctx: async () => {
      if (context === null) {
        try {
          context = await deps.mf();
        } catch (error) {
          notes.push(errorText(error));
          context = undefined;
        }
      }
      return context;
    },
  };

  const threads = new Map<string, 'feed' | 'intake'>();
  for (const item of s.feed.items) {
    if (item.digestTs) threads.set(item.digestTs, 'feed');
    if (item.reportedTs) threads.set(item.reportedTs, 'feed');
  }
  for (const item of s.intake) if (item.slackTs) threads.set(item.slackTs, 'intake');

  const oldest = String(Math.floor(Date.parse(deps.nowIso) / 1000) - (deps.lookbackDays ?? 14) * 86400);
  const messages = (await deps.channelMessages(oldest)).filter((m) => threads.has(m.ts));

  if (!state.started) {
    for (const m of messages) state.handled[m.ts] = m.latestReply ?? m.ts;
    state.started = true;
    await deps.writeState(state);
    return { handled: 0, notes: ['開始時点までの返信は読み終えたものとしました'] };
  }

  let handled = 0;
  for (const m of messages) {
    const seen = state.handled[m.ts] ?? m.ts;
    if (!m.latestReply || Number(m.latestReply) <= Number(seen)) continue;
    const kind = threads.get(m.ts)!;
    const fresh = (await deps.replies(m.ts))
      .filter((r) => !r.botId && Number(r.ts) > Number(seen))
      .sort((a, b) => Number(a.ts) - Number(b.ts));
    for (const reply of fresh) {
      let answer: string | undefined;
      try {
        answer = await handleReply(s, kind, m.ts, reply);
      } catch (error) {
        answer = `処理できませんでした：${errorText(error)}`;
      }
      if (answer) await deps.post(answer, m.ts);
      state.handled[m.ts] = reply.ts;
      handled += 1;
    }
    const latest = fresh.at(-1)?.ts ?? m.latestReply;
    if (Number(latest) > Number(state.handled[m.ts] ?? 0)) state.handled[m.ts] = latest;
  }

  if (handled > 0) {
    await deps.writeFeed(s.feed);
    await deps.writeIntake(s.intake);
    await deps.writeRules(s.rules);
  }
  await deps.writeState(s.state);
  return { handled, notes };
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
}

export const readTalkState = () => readJson<TalkState>(STATE, { started: false, handled: {}, pending: {} });
export const writeTalkState = (state: TalkState) => writeJson(STATE, state);
export const readFeedRules = () => readJson<FeedRule[]>(RULES, []);

export function defaultTalkDeps(): TalkDeps {
  const channel = REVIEW_NOTIFY.slackChannelId;
  return {
    nowIso: new Date().toISOString(),
    async channelMessages(oldest) {
      const rows = await listChannelMessages({ channel, oldest });
      return rows.map((row) => ({ ts: row.ts, latestReply: row.latestReply }));
    },
    async replies(threadTs) {
      const rows = await listThreadReplies({ channel, threadTs });
      return rows.map((row) => ({ ts: row.ts, text: row.text, botId: row.botId }));
    },
    async post(text, threadTs) {
      const result = await postMessage({ channel, text, threadTs });
      return { ok: result.ok };
    },
    readFeed: readLedgerFile,
    writeFeed: writeLedgerFile,
    readIntake: () => readJson<LedgerItem[]>(INTAKE_LEDGER, []),
    writeIntake: (items) => writeJson(INTAKE_LEDGER, items),
    readState: readTalkState,
    writeState: writeTalkState,
    readRules: readFeedRules,
    writeRules: (rules) => writeJson(RULES, rules),
    async mf() {
      const apiKey = env('MF_API_KEY');
      const officeCode = env('MF_OFFICE_CODE');
      if (!apiKey || !officeCode) return undefined;
      const { accessToken } = await exchangeApiKey(apiKey);
      return {
        feed: createFeedClient({ officeCode, accessToken }),
        editor: createJournalEditor({ officeCode, accessToken }),
        master: await loadMaster({ officeCode, accessToken }),
        intakePoster: (items) => connectPoster(items),
      };
    },
    interpreter: talkEnabled() ? (master) => createInterpreter(master) : undefined,
  };
}
