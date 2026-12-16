// 連携明細の台帳と、Slack の日次まとめ。登録は定型の返信で指定された番号だけ。

import type { BranchSide, FeedSide, Proposal } from './suggest.js';

export type FeedStatus = '開始前' | '確認待ち' | '案なし' | '保留' | '登録済み' | '登録失敗' | 'MFで処理済み';

export type FeedItem = {
  txnId: string;
  date: string;
  content: string;
  side: FeedSide;
  value: number;
  source: string;
  status: FeedStatus;
  proposal?: Proposal;
  no?: number;
  digestTs?: string;
  approved?: boolean;
  journalId?: string;
  error?: string;
  auto?: boolean;
  autoNo?: number;
  reportedTs?: string;
  subAccountId?: string;
  remark?: string;
};

export type FeedLedger = {
  baselineDone: boolean;
  lastDigestDate?: string;
  items: FeedItem[];
};

export type FeedReply = { kind: '登録' | '保留'; numbers?: number[] };

const OPEN: FeedStatus[] = ['確認待ち', '案なし', '保留'];

export function isOpen(item: FeedItem): boolean {
  return OPEN.includes(item.status);
}

function yen(value: number): string {
  return `${value.toLocaleString('ja-JP')}円`;
}

function sideLabel(side: BranchSide): string {
  const name = side.subAccountName ? `${side.accountName}／${side.subAccountName}` : side.accountName;
  const notes = [side.taxName, side.invoiceKind === 'INVOICE_KIND_QUALIFIED' ? '適格' : undefined].filter(Boolean);
  return notes.length ? `${name}（${notes.join('・')}）` : name;
}

export function proposalLine(item: FeedItem): string {
  const failed = item.error ? `（自動登録できませんでした：${item.error}）` : '';
  if (!item.proposal) return '   案なし：過去の仕訳が見つかりません。MFの画面で登録してください';
  const p = item.proposal;
  const where = item.side === 'EXPENSE' ? '借方' : '貸方';
  const basis = p.basis === '今後もの指示' ? '「今後も」の指示'
    : p.basis === 'Slackの指示' ? 'Slackの指示'
      : `過去の${p.basis} ${p.votes}/${p.total}件`;
  return `   案：${where} ${sideLabel(p.counter)}　← ${basis}${failed}`;
}

export function counterLabel(item: FeedItem): string {
  return item.proposal ? sideLabel(item.proposal.counter) : '';
}

function shorten(content: string, max = 70): string {
  return content.length > max ? `${content.slice(0, max - 1)}…` : content;
}

function head(item: FeedItem): string {
  const date = item.date.slice(5).replace('-', '/');
  return `${date} ${item.source}　${shorten(item.content)}　${item.side === 'EXPENSE' ? '出金' : '入金'} ${yen(item.value)}`;
}

/** 確認が要る明細（番号つき）と、確認なしで登録した明細の報告。 */
export function digestText(asks: FeedItem[], today: string, autoDone: FeedItem[] = []): string {
  const lines = [`🏦 経理AG 連携明細（${today}）`];
  if (autoDone.length > 0) {
    const total = autoDone.reduce((sum, item) => sum + item.value, 0);
    lines.push('', `✅ これまでと同じ取引として、確認なしでMFに登録しました（${autoDone.length}件・計 ${yen(total)}）`);
    for (const item of autoDone) lines.push(`A${item.autoNo}. ${head(item)} → ${item.proposal ? item.proposal.counter.accountName : ''}`);
    lines.push('違っていたら、このスレッドで「A3は支払手数料に」のように書いてください。');
  }
  if (asks.length === 0) return lines.join('\n');
  lines.push('', `📝 これまでと違う取引です。確認してください（${asks.length}件）`);
  for (const item of asks) {
    lines.push(`${item.no}. ${head(item)}`);
    lines.push(proposalLine(item));
  }
  lines.push(
    '',
    'このスレッドに、1行目で指示してください。',
    '・登録してよい … 案のある明細をすべて登録',
    '・登録してよい 1 3 … 指定した番号だけ登録',
    '・保留 2 … その番号は登録しない',
    '・「1は支払手数料、課税仕入10%で登録して」のように、科目や税区分を直す指示も書けます。「今後も」と書くと次から同じ科目で自動登録します',
    '見ただけでは登録しません。',
  );
  return lines.join('\n');
}

export function parseFeedReply(text: string): FeedReply | undefined {
  const line = (text.trim().split('\n')[0] ?? '').normalize('NFKC').trim();
  const match = line.match(/^(登録してよい|保留)(?:\s+([\d\s,、]+))?$/);
  if (!match) return undefined;
  const kind = match[1] === '登録してよい' ? '登録' : '保留';
  if (!match[2]) return { kind };
  const numbers = match[2].split(/[\s,、]+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return numbers.length ? { kind, numbers } : undefined;
}

/** まとめのスレッドの返信を古い順に当てる。ボットの投稿と、まとめより前の投稿は見ない。 */
export function applyFeedReplies(
  items: FeedItem[],
  digestTs: string,
  replies: { ts: string; text: string; botId?: string }[],
): { items: FeedItem[]; notes: string[] } {
  const notes: string[] = [];
  const fresh = replies
    .filter((reply) => !reply.botId && Number(reply.ts) > Number(digestTs))
    .sort((a, b) => Number(a.ts) - Number(b.ts));
  let next = items;
  for (const reply of fresh) {
    const parsed = parseFeedReply(reply.text);
    if (!parsed) continue;
    next = next.map((item) => {
      if (item.digestTs !== digestTs || !isOpen(item)) return item;
      if (parsed.numbers && !parsed.numbers.includes(item.no ?? -1)) return item;
      if (parsed.kind === '保留') return { ...item, status: '保留', approved: false };
      if (!item.proposal) {
        if (parsed.numbers) notes.push(`${item.no}番は仕訳案が無いので登録しません`);
        return item;
      }
      return { ...item, status: '確認待ち', approved: true };
    });
  }
  return { items: next, notes: [...new Set(notes)] };
}

export function resultText(done: FeedItem[], failed: FeedItem[]): string | undefined {
  if (done.length === 0 && failed.length === 0) return undefined;
  const lines: string[] = [];
  if (done.length) lines.push(`✅ MFに登録しました：${done.map((item) => item.no).join(', ')}（${done.length}件）`);
  for (const item of failed) lines.push(`⚠️ ${item.no}番は登録できませんでした：${item.error ?? '理由不明'}`);
  return lines.join('\n');
}
