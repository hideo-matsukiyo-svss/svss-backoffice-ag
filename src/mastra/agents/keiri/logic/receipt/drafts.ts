// 受領返信（§1）と督促（§3-4）の文案。手順書の定型文どおり。
// ここで作るのは下書きだけ。送信済みかどうかは送信の実績を読み戻して別に記録する（ここでは扱わない）。

import type { ExpectedInvoice } from './reconcile.js';

export type Draft = {
  kind: '督促' | '受領返信';
  key: string;
  to: string;
  subject: string;
  body: string;
  state: '下書き';
};

/** "2026-12" → "2026年12月" */
export function formatMonth(ym: string): string {
  const [y, m] = ym.split('-');
  return `${y}年${Number(m)}月`;
}

export function dunningKey(vendorKey: string, accrualMonth: string): string {
  return `${accrualMonth}:${vendorKey}`;
}

/** 確認済みの窓口が無ければ作らない（宛名・宛先を推測しない） */
export function dunningDraft(e: ExpectedInvoice): Draft | null {
  if (!e.contact?.addressee || !e.contact.email) return null;
  const ym = formatMonth(e.accrualMonth);
  return {
    kind: '督促',
    key: dunningKey(e.vendorKey, e.accrualMonth),
    to: e.contact.email,
    subject: `${ym}分の請求書送付のお願い`,
    body: [
      e.contact.addressee,
      '',
      'いつもお世話になりありがとうございます。',
      `${ym}分の請求書が、現時点で確認できておりません。お手数ですが、invoice@svss.ltd 宛てにお送りいただけますでしょうか。`,
      '行き違いで既にお送りいただいていましたら、ご容赦ください。',
      'どうぞよろしくお願いいたします。',
      '',
      '松清',
    ].join('\n'),
    state: '下書き',
  };
}

export type NewReceipt = {
  sourceKey: string;          // 原本の版ごとのキー（同一版の再送は同じキー）
  savedVerified: boolean;     // 原本の保存を読み戻して確認済み
  defects: string[];          // 宛名・金額・税・口座変更・二重請求などの不備
  contact?: { addressee: string; email: string }; // 確認済みの送信元と宛名（姓＋様／正式名称＋御中）
  alreadyReplied?: boolean;   // 返信済み・既存下書きあり
};

export type ReplyPlan =
  | { kind: 'draft'; draft: Draft }
  | { kind: 'skip'; sourceKey: string; reason: string }
  | { kind: 'hold'; sourceKey: string; reason: string };

/** 新着の受領に対する返信下書き。不備・宛名不明・未保存は保留、既存は作らない */
export function planReceiptReply(r: NewReceipt, repliedKeys: Set<string>): ReplyPlan {
  if (r.alreadyReplied || repliedKeys.has(r.sourceKey)) {
    return { kind: 'skip', sourceKey: r.sourceKey, reason: '返信済み・下書き済み・同一版の再送' };
  }
  if (r.defects.length > 0) return { kind: 'hold', sourceKey: r.sourceKey, reason: `不備: ${r.defects.join(' / ')}` };
  if (!r.savedVerified) return { kind: 'hold', sourceKey: r.sourceKey, reason: '原本の保存を確認できていない' };
  if (!r.contact?.addressee || !r.contact.email) return { kind: 'hold', sourceKey: r.sourceKey, reason: '宛先・宛名を確認できない' };
  return {
    kind: 'draft',
    draft: {
      kind: '受領返信',
      key: r.sourceKey,
      to: r.contact.email,
      subject: '', // 元メールへの返信として保存するので件名は元メールのまま
      body: [
        r.contact.addressee,
        '',
        'いつもお世話になりありがとうございます。',
        '請求書を受領しました。',
        '',
        '内容を確認の上、振込手続きを取らせていただきます。',
        '引き続きどうぞよろしくお願いいたします。',
        '',
        '松清',
      ].join('\n'),
      state: '下書き',
    },
  };
}
