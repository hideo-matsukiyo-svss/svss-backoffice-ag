// UC-P4 請求書送付。判断はルールで確定。送付そのものは人がやる。

import {
  nthBusinessDayFromMonthEnd,
  firstBusinessDayOfMonth,
  businessDayOfMonth,
} from '../../../shared/businessDays.js';
import { COMPANY_HOLIDAYS } from '../../../shared/holidays.js';

export type BillingModel = '従量' | '定額';

export type BillingContract = {
  id: string;
  clientName: string;
  directorName: string;
  directorEmail: string;
  billingModel: BillingModel;
  unitPrice: number;
  unitLabel: string;
};

export type SendStage =
  | '人数確認'
  | 'リマインド'
  | 'エスカレーション'
  | '下書き'
  | '送付確認'
  | '対象外日';

export type SendSchedule = {
  stage: SendStage;
  fromEnd: number | null;
  businessDay: number;
  billingMonth: string; // YYYY-MM 請求対象月
  note: string;
};

export type InvoiceDraft = {
  contractId: string;
  clientName: string;
  directorName: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  subject: string;
  body: string;
};

function holidays(): Set<string> {
  return new Set(COMPANY_HOLIDAYS);
}

function ym(today: string): string {
  return today.slice(0, 7);
}

function previousMonth(today: string): string {
  const d = new Date(today + 'T00:00:00');
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function decideSendSchedule(today: string): SendSchedule {
  const h = holidays();
  const fromEnd = nthBusinessDayFromMonthEnd(today, h);
  const { businessDay, todayIsBusinessDay } = businessDayOfMonth(today, h);
  const t = new Date(today + 'T00:00:00');
  const firstThisMonth = firstBusinessDayOfMonth(t.getFullYear(), t.getMonth(), h);

  if (todayIsBusinessDay && today === firstThisMonth) {
    return {
      stage: '送付確認',
      fromEnd,
      businessDay,
      billingMonth: previousMonth(today),
      note: '月初第1営業日：経理が下書きを確認し、人が送付する',
    };
  }
  if (fromEnd === 5) {
    return {
      stage: '人数確認',
      fromEnd,
      businessDay,
      billingMonth: ym(today),
      note: '月末第5営業日：従量課金の利用人数をディレクターへ確認',
    };
  }
  if (fromEnd === 3) {
    return {
      stage: 'リマインド',
      fromEnd,
      businessDay,
      billingMonth: ym(today),
      note: '月末第3営業日：未回答ディレクターへフレンドリーリマインド',
    };
  }
  if (fromEnd === 2) {
    return {
      stage: 'エスカレーション',
      fromEnd,
      businessDay,
      billingMonth: ym(today),
      note: '月末第2営業日：未回答を経理担当へ渡し、個別連絡する',
    };
  }
  if (fromEnd === 1) {
    return {
      stage: '下書き',
      fromEnd,
      businessDay,
      billingMonth: ym(today),
      note: '月末最終営業日：人数×単価でMF請求メール下書きを作る（未送信）',
    };
  }
  return {
    stage: '対象外日',
    fromEnd,
    businessDay,
    billingMonth: ym(today),
    note: '請求書送付の作業日ではない',
  };
}

export function usageBased(contracts: BillingContract[]): BillingContract[] {
  return contracts.filter((c) => c.billingModel === '従量');
}

export function groupByDirector(
  contracts: BillingContract[],
): Map<string, BillingContract[]> {
  const map = new Map<string, BillingContract[]>();
  for (const c of contracts) {
    const list = map.get(c.directorName) ?? [];
    list.push(c);
    map.set(c.directorName, list);
  }
  return map;
}

export function unanswered(
  contracts: BillingContract[],
  headcounts: Record<string, number>,
): BillingContract[] {
  return usageBased(contracts).filter((c) => headcounts[c.id] == null);
}

export function calculateAmount(unitPrice: number, quantity: number): number {
  return unitPrice * quantity;
}

export function buildDrafts(
  contracts: BillingContract[],
  headcounts: Record<string, number>,
  billingMonth: string,
): InvoiceDraft[] {
  const [y, m] = billingMonth.split('-');
  const label = `${y}年${Number(m)}月`;
  const drafts: InvoiceDraft[] = [];
  for (const c of usageBased(contracts)) {
    const qty = headcounts[c.id];
    if (qty == null) continue;
    const amount = calculateAmount(c.unitPrice, qty);
    drafts.push({
      contractId: c.id,
      clientName: c.clientName,
      directorName: c.directorName,
      quantity: qty,
      unitPrice: c.unitPrice,
      amount,
      subject: `【下書き】${c.clientName} 様 ${label}分 ご請求書`,
      body:
        `${c.clientName} 様\n\n` +
        `${label}分（${c.unitLabel} × ${qty}）¥${amount.toLocaleString()} をご請求いたします。\n` +
        `※AGが作成した下書きです。送付は経理担当者が行います。`,
    });
  }
  return drafts;
}

export function formatDirectorAsk(args: {
  directorName: string;
  clients: BillingContract[];
  billingMonth: string;
  remind: boolean;
}): string {
  const [y, m] = args.billingMonth.split('-');
  const label = `${y}年${Number(m)}月`;
  const names = args.clients.map((c) => `・${c.clientName}`).join('\n');
  const head = args.remind
    ? `本日が人数ご回答の期限です。お手数ですがご確認をお願いいたします。`
    : `${label}分の従量課金について、担当クライアントの利用人数（件数）をご回答ください。`;
  return `✉️ 経理AG 請求書送付（人数確認）\n宛先: ${args.directorName}\n${head}\n${names}`;
}

export function formatEscalate(unansweredList: BillingContract[]): string {
  const lines = unansweredList.map(
    (c) => `・${c.directorName} / ${c.clientName}`,
  );
  return `🔴 経理AG 請求書送付 未回答\n経理担当から個別連絡してください。\n${lines.join('\n')}`;
}

export function formatDraftSummary(drafts: InvoiceDraft[]): string {
  if (drafts.length === 0) {
    return '✉️ 経理AG 請求書送付\n下書きを作れる件数はありません（人数未回答）。送付はしていません。';
  }
  const lines = drafts.map(
    (d) => `・${d.clientName}  ¥${d.amount.toLocaleString()}（${d.quantity} × ${d.unitPrice.toLocaleString()}）`,
  );
  return `✉️ 経理AG 請求書送付（下書き・未送信）\n${lines.join('\n')}\n※送付ボタンは人が押します。`;
}
