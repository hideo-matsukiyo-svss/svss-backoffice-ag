import { writeGold } from '../../../shared/gold/writer.js';
import {
  draftOwnTemplate,
  draftOtherParty,
  formatDraftSlack,
  type ContractService,
  type ContractTerms,
  type DraftResult,
} from '../logic/contract-draft.js';

export async function runContractDraft(args: {
  service: ContractService;
  terms: ContractTerms;
  otherText?: string;
}): Promise<{ draft: DraftResult; recorded: boolean; slackText: string }> {
  const draft = args.otherText
    ? draftOtherParty(args.service, args.terms, args.otherText)
    : draftOwnTemplate(args.service, args.terms);
  const slackText = formatDraftSlack(draft);
  const { recorded } = await writeGold({
    id: `contract_draft_${args.service}_${args.terms.clientName}_${args.terms.period}`,
    title: `契約書ドラフト: ${args.service} / ${args.terms.clientName}`,
    domain: '法務',
    judgmentKind: args.otherText ? '型3(兆候)' : '型4(機械)',
    detection: args.otherText ? '要確認' : '検知',
    triage: '人レビュー',
    severity: '確認',
    status: '承認待ち',
    rationale: slackText,
    memo: draft.mention,
    decidedAt: new Date().toISOString(),
  });
  return { draft, recorded, slackText };
}
