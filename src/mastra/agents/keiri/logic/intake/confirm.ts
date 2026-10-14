// Slack の定型返信だけが本登録の関門。見たことや自由文では登録しない。

import { createHash } from 'node:crypto';
import type { InvoiceReading } from './invoice-fields.js';
import type { MfJournalDraft } from './mf-journal.js';

export type IntakeChannel = '受領請求書' | '立替経費';

export type IntakeStatus = '質問中' | '確認待ち' | '保留' | '見送り' | '登録済み' | 'リンクのみ' | '照合できない';

export type ReplyKind = '登録してよい' | '修正' | '保留' | '対象外';

export type ConfirmContent = {
  transactionDate: string;
  debitAccount: string;
  debitTax: string;
  debitAmount: number;
  creditAccount: string;
  creditTax: string;
  creditAmount: number;
  fileSha256: string;
  description?: string;
};

export type LedgerItem = {
  key: string;
  channel: IntakeChannel;
  status: IntakeStatus;
  fingerprint: string;
  approvedFingerprint?: string;
  journalId?: string;
  voucherAttached?: boolean;
  slackTs?: string;
  text: string;
  mf?: MfJournalDraft;
};

export type IntakeNotice = {
  key: string;
  channel: IntakeChannel;
  status: '質問中' | '確認待ち' | 'リンクのみ';
  fingerprint: string;
  text: string;
  mf?: MfJournalDraft;
};

export type RegisterPlan =
  | { type: '止める'; reason: string }
  | { type: 'スキップ' }
  | { type: '仕訳を登録'; attachVoucher: boolean }
  | { type: '証憑だけ付ける'; journalId: string };

export type JournalPoster = {
  find(key: string): Promise<{ journalId: string; voucherAttached: boolean } | null>;
  postJournal(item: LedgerItem): Promise<{ journalId: string }>;
  attachVoucher(journalId: string, item: LedgerItem): Promise<void>;
};

export function parseReply(text: string): ReplyKind {
  const line = text.trim().split('\n')[0]?.trim() ?? '';
  if (line === '登録してよい') return '登録してよい';
  if (line === '修正' || line.startsWith('修正 ')) return '修正';
  if (line === '保留') return '保留';
  return '対象外';
}

export function contentFingerprint(content: ConfirmContent): string {
  return [
    content.transactionDate,
    content.debitAccount,
    content.debitTax,
    String(content.debitAmount),
    content.creditAccount,
    content.creditTax,
    String(content.creditAmount),
    content.fileSha256,
    content.description ?? '',
  ].join('|');
}

export function intakeGoldId(key: string, fingerprint: string): string {
  const digest = createHash('sha256').update(`${key}|${fingerprint}`).digest('hex').slice(0, 16);
  return `keiri_intake_${digest}`;
}

export function questionText(args: {
  channel: IntakeChannel;
  fileLabel: string;
  reason: string;
  reading?: InvoiceReading;
  accountNote?: string;
}): string {
  const lines = [
    `📒 経理AG 仕訳の質問（${args.channel}）`,
    `ファイル: ${args.fileLabel}`,
  ];
  if (args.reading) {
    const reading = args.reading;
    lines.push(`日付: ${reading.date ?? '読めません'}`);
    lines.push(`金額: ${reading.amount == null ? '読めません' : `${reading.amount.toLocaleString('ja-JP')}円`}`);
    lines.push(`摘要: ${reading.description ?? '読めません'}`);
    lines.push(reading.qualified === 'あり'
      ? `適格番号: あり（${reading.qualifiedNumber}）`
      : `適格番号: ${reading.qualified}`);
    lines.push(args.accountNote ?? '科目は摘要から決まりませんでした。');
  } else {
    lines.push(args.reason, '日付・金額・取引先・科目が揃ってから、確認依頼を出します。');
  }
  return lines.join('\n');
}

export function linkOnlyText(args: { url: string; reason: string }): string {
  return [
    '📒 経理AG 請求書リンク',
    args.reason,
    '仕訳候補は作っていません。',
    args.url,
  ].join('\n');
}

export function confirmationText(args: { channel: IntakeChannel; fileLabel: string; content: ConfirmContent }): string {
  const lines = [
    `📒 経理AG 仕訳の確認（${args.channel}）`,
    `ファイル: ${args.fileLabel}`,
    `取引日: ${args.content.transactionDate}`,
    ...(args.content.description ? [`摘要: ${args.content.description}`] : []),
    `借方: ${args.content.debitAccount} / ${args.content.debitTax} / ${args.content.debitAmount.toLocaleString('ja-JP')}円`,
    `貸方: ${args.content.creditAccount} / ${args.content.creditTax} / ${args.content.creditAmount.toLocaleString('ja-JP')}円`,
  ];
  if (args.channel === '受領請求書') {
    lines.push('本登録するとき、このファイルを仕訳の証憑として付けます。');
  }
  lines.push('返信は1行目を「登録してよい」「修正 内容」「保留」のいずれかにしてください。');
  lines.push('見ただけでは登録しません。');
  return lines.join('\n');
}

export function mergeNotice(items: LedgerItem[], notice: IntakeNotice): { items: LedgerItem[]; post: boolean } {
  const index = items.findIndex((item) => item.key === notice.key);
  if (index < 0) {
    return {
      post: true,
      items: [...items, { ...notice, voucherAttached: false }],
    };
  }
  const current = items[index];
  if (current.status === '見送り') return { items, post: false };
  if (current.fingerprint === notice.fingerprint) return { items, post: false };
  const next = items.slice();
  next[index] = {
    ...current,
    status: notice.status,
    fingerprint: notice.fingerprint,
    text: notice.text,
    mf: notice.status === '確認待ち' ? notice.mf ?? current.mf : undefined,
    approvedFingerprint: undefined,
    slackTs: undefined,
  };
  return { items: next, post: true };
}

export function latestReply(
  replies: { ts: string; text: string; botId?: string }[],
  askedTs: string | undefined,
): string | undefined {
  const asked = Number(askedTs);
  const fresh = replies.filter((reply) => {
    if (reply.botId) return false;
    const ts = Number(reply.ts);
    return Number.isFinite(ts) && Number.isFinite(asked) && ts > asked;
  });
  fresh.sort((a, b) => Number(a.ts) - Number(b.ts));
  return fresh.at(-1)?.text;
}

export function applyReply(item: LedgerItem, replyText: string | undefined): LedgerItem {
  if (!replyText) return item;
  const reply = parseReply(replyText);
  if (reply === '対象外' || item.status === 'リンクのみ' || item.status === '登録済み' || item.status === '見送り') return item;
  if (reply === '保留') return { ...item, status: '保留', approvedFingerprint: undefined };
  if (reply === '修正') return { ...item, status: '質問中', approvedFingerprint: undefined };
  if (item.status !== '確認待ち' && item.status !== '照合できない') return item;
  return { ...item, approvedFingerprint: item.fingerprint };
}

export function planRegistration(item: LedgerItem): RegisterPlan {
  if (item.status === '見送り') return { type: 'スキップ' };
  if (item.status === '登録済み' && (item.channel !== '受領請求書' || item.voucherAttached)) {
    return { type: 'スキップ' };
  }
  if (item.approvedFingerprint !== item.fingerprint) {
    return { type: '止める', reason: 'この内容への「登録してよい」がありません' };
  }
  if (item.channel === '受領請求書' && item.journalId && !item.voucherAttached) {
    return { type: '証憑だけ付ける', journalId: item.journalId };
  }
  if (item.journalId) return { type: 'スキップ' };
  return { type: '仕訳を登録', attachVoucher: item.channel === '受領請求書' };
}

/** 承認済みの1件を登録する。仕訳が既にあるときは作り直さない。 */
export async function commitApproved(item: LedgerItem, poster: JournalPoster): Promise<LedgerItem> {
  const plan = planRegistration(item);
  if (plan.type === '止める' || plan.type === 'スキップ') return item;
  const existing = await poster.find(item.key);
  if (plan.type === '証憑だけ付ける' || (existing && item.channel === '受領請求書' && !existing.voucherAttached)) {
    const journalId = existing?.journalId ?? (plan.type === '証憑だけ付ける' ? plan.journalId : '');
    if (!journalId) return { ...item, status: '照合できない' };
    try {
      await poster.attachVoucher(journalId, item);
    } catch {
      return { ...item, status: '照合できない', journalId, voucherAttached: false };
    }
    return { ...item, status: '登録済み', journalId, voucherAttached: true };
  }
  if (existing) {
    return {
      ...item,
      status: '登録済み',
      journalId: existing.journalId,
      voucherAttached: item.channel !== '受領請求書' || existing.voucherAttached,
    };
  }
  if (plan.type !== '仕訳を登録') return { ...item, status: '照合できない' };
  let journalId: string;
  try {
    journalId = (await poster.postJournal(item)).journalId;
  } catch {
    return { ...item, status: '照合できない' };
  }
  if (!plan.attachVoucher) return { ...item, status: '登録済み', journalId, voucherAttached: false };
  try {
    await poster.attachVoucher(journalId, item);
  } catch {
    return { ...item, status: '照合できない', journalId, voucherAttached: false };
  }
  return { ...item, status: '登録済み', journalId, voucherAttached: true };
}
