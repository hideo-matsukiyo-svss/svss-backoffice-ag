import { writeGold } from '../../../shared/gold/writer.js';
import { loadHeadcounts } from '../tools/headcounts.js';
import { fetchBillingContracts } from '../../../shared/contracts/store.js';
import {
  decideSendSchedule,
  unanswered,
  usageBased,
  groupByDirector,
  buildDrafts,
  formatDirectorAsk,
  formatEscalate,
  formatDraftSummary,
  type SendSchedule,
  type InvoiceDraft,
} from '../logic/invoice-send.js';

export type InvoiceSendRun = {
  schedule: SendSchedule;
  drafts: InvoiceDraft[];
  slack: { text: string; post: boolean }[];
};

export async function runInvoiceSend(today: string): Promise<InvoiceSendRun> {
  const schedule = decideSendSchedule(today);
  const contracts = await fetchBillingContracts();
  const headcounts = loadHeadcounts(schedule.billingMonth);
  const usage = usageBased(contracts);
  const slack: InvoiceSendRun['slack'] = [];
  let drafts: InvoiceDraft[] = [];

  if (schedule.stage === '人数確認' || schedule.stage === 'リマインド') {
    const groups = groupByDirector(usage);
    for (const [director, clients] of groups) {
      const pending = unanswered(clients, headcounts);
      if (pending.length === 0) continue;
      const text = formatDirectorAsk({
        directorName: director,
        clients: pending,
        billingMonth: schedule.billingMonth,
        remind: schedule.stage === 'リマインド',
      });
      const { recorded } = await writeGold({
        id: `${today}_keiri_send_ask_${director}`,
        title: `請求送付人数確認: ${director}（${schedule.billingMonth}）`,
        domain: '経理',
        judgmentKind: '型4(機械)',
        detection: '検知',
        triage: '自動OK',
        severity: '記録',
        rationale: text,
        memo: schedule.stage,
        decidedAt: new Date().toISOString(),
      });
      slack.push({ text, post: recorded });
    }
  }

  if (schedule.stage === 'エスカレーション') {
    const pending = unanswered(contracts, headcounts);
    if (pending.length > 0) {
      const text = formatEscalate(pending);
      const { recorded } = await writeGold({
        id: `${today}_keiri_send_escalate`,
        title: `請求送付未回答エスカレ（${schedule.billingMonth}）`,
        domain: '経理',
        judgmentKind: '型4(機械)',
        detection: '要確認',
        triage: '人レビュー',
        severity: '確認',
        status: '承認待ち',
        rationale: text,
        memo: pending.map((c) => c.id).join(','),
        decidedAt: new Date().toISOString(),
      });
      slack.push({ text, post: recorded });
    }
  }

  if (schedule.stage === '下書き' || schedule.stage === '送付確認') {
    drafts = buildDrafts(contracts, headcounts, schedule.billingMonth);
    const text = formatDraftSummary(drafts);
    const { recorded } = await writeGold({
      id: `${schedule.billingMonth}_keiri_send_drafts`,
      title: `請求送付下書き（${schedule.billingMonth}）`,
      domain: '経理',
      judgmentKind: '型4(機械)',
      detection: '検知',
      triage: '自動OK',
      severity: '記録',
      rationale: text,
      memo: `${drafts.length}件 未送信`,
      decidedAt: new Date().toISOString(),
    });
    slack.push({ text, post: recorded });
  }

  return { schedule, drafts, slack };
}
