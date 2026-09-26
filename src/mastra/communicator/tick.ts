// Communicator の tick＝受付・起動・通知。業務判断は持たない。
// 登録された部門ランナーを順に回すハブ。締結後は CLOUDSIGN_SOURCE / CLOUDSIGN_DRIVE_WRITE。
// Q&A と契約ドラフトはイベント入口（npm run qa / contract-draft）。締結後の単体は npm run cloudsign。

import { invoiceFollowWorkflow } from '../agents/keiri/workflows/invoice-follow.workflow.js';
import { targetMonthOf } from '../agents/keiri/logic/reconcile.js';
import { notifyPending, notifyPosted, type NotifyResult } from './notify.js';
import { runInvoiceSend, type InvoiceSendRun } from '../agents/keiri/runners/invoice-send.js';
import { runJournalBatch, type JournalRun } from '../agents/keiri/runners/journal.js';
import { runJournalIntake, type JournalIntakeRun } from '../agents/keiri/runners/journal-intake.js';
import { runCloudsignBatch, type CloudsignRun } from '../agents/houmu/runners/cloudsign.js';
import { syncIntakeFolder } from '../shared/contracts/intake.js';
import type { SlackPostResult } from '../shared/slack/client.js';

export type TickInput = {
  today: string;
};

export type TickResult = {
  follow: {
    status: string;
    result?: unknown;
    error?: unknown;
    notify: NotifyResult;
  };
  send: InvoiceSendRun;
  journal: JournalRun;
  intake: JournalIntakeRun;
  houmu: CloudsignRun;
  contracts: { seen: number; saved: number; note: string };
  extraNotify: SlackPostResult[];
};

async function safe<T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.error(`[tick:${label}]`, e);
    return fallback;
  }
}

export async function tick(input: TickInput): Promise<TickResult> {
  const run =
    (await (invoiceFollowWorkflow as any).createRunAsync?.()) ??
    (await (invoiceFollowWorkflow as any).createRun());
  const res = await run.start({ inputData: { today: input.today } });

  let followNotify: NotifyResult = { skipped: true, reason: 'workflow 未成功', items: [] };
  if (res.status === 'success') {
    const month = targetMonthOf(input.today);
    followNotify = await notifyPending(input.today, month, res.result);
  }

  const send = await safe(
    'invoice-send',
    () => runInvoiceSend(input.today),
    {
      schedule: {
        stage: '対象外日' as const,
        fromEnd: null,
        businessDay: 0,
        billingMonth: input.today.slice(0, 7),
        note: '実行失敗',
      },
      drafts: [],
      slack: [],
    },
  );
  const journal = await safe(
    'journal',
    () => runJournalBatch(input.today, { record: process.env.JOURNAL_TICK === '1' }),
    { judged: [], slack: [] },
  );
  const intake = process.env.JOURNAL_INTAKE === '1'
    ? await safe('journal-intake', () => runJournalIntake(), {
        enabled: false,
        notes: ['仕訳の取込に失敗しました'],
        posted: 0,
        ledger: [],
      })
    : { enabled: false, notes: [], posted: 0, ledger: [] };
  const contracts = await safe('contracts', () => syncIntakeFolder(), {
    seen: 0,
    saved: 0,
    note: '実行失敗',
  });
  const houmu = await safe('cloudsign', () => runCloudsignBatch(), {
    items: [],
    slack: [],
    source: 'mock',
    write: false,
    notes: ['実行失敗'],
  });

  const extraNotify = await notifyPosted([
    ...send.slack,
    ...journal.slack,
    ...houmu.slack,
  ]);

  return {
    follow: {
      status: res.status,
      result: res.status === 'success' ? res.result : undefined,
      error: (res as { error?: unknown }).error,
      notify: followNotify,
    },
    send,
    journal,
    intake,
    houmu,
    contracts,
    extraNotify,
  };
}
