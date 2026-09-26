// 締結後フロー：パース → 種別 → 取引先 → 格納プラン。Drive 実書きは runner がフラグで行う。

import {
  classifyCloudSignMail,
  parseCompletion,
  type RawMail,
} from '../tools/cloudsign/parser.js';
import { classifyContract } from '../tools/cloudsign/contract-classify.js';
import { matchPartner, type PartnerRecord } from '../tools/cloudsign/partner-match.js';
import {
  planStorage,
  type StoragePlan,
  type StoreResult,
} from '../tools/cloudsign/drive-store.js';
import { docKey } from '../tools/cloudsign/tool.js';
import type { CloudSignCompletion } from '../tools/cloudsign/parser.js';
import type { ClassifyResult } from '../tools/cloudsign/contract-classify.js';
import type { MatchResult } from '../tools/cloudsign/partner-match.js';

export type PersistSkip = 'dry_run' | 'already_recorded' | 'store_failed' | 'no_pdf_bytes';

export type CloudsignProcessed = {
  skipped?: 'rejected' | 'other';
  docKey?: string;
  completion?: CloudSignCompletion;
  classify?: ClassifyResult;
  match?: MatchResult;
  storage?: StoragePlan;
  slackCase?: 'A' | 'B' | 'C' | 'D' | '周知';
  stored?: StoreResult;
  persistSkipped?: PersistSkip;
  persistError?: string;
};

export function processCloudsignMail(
  mail: RawMail,
  master: PartnerRecord[],
): CloudsignProcessed {
  const kind = classifyCloudSignMail(mail);
  if (kind === 'rejected' || kind === 'other') return { skipped: kind };

  const completion = parseCompletion(mail);
  const classify = classifyContract(completion.docTitle);
  const match = matchPartner(completion.primaryCounterparty, completion.docTitle, master);
  const storage = planStorage(completion.hasPdf, classify, match);

  let slackCase: CloudsignProcessed['slackCase'] = '周知';
  if (storage.hold) slackCase = 'D';
  else if (classify.needsReview) slackCase = 'A';
  else if (match.slackCase === 'B' || match.slackCase === 'C') slackCase = match.slackCase;
  else slackCase = '周知';

  return {
    docKey: docKey(completion),
    completion,
    classify,
    match,
    storage,
    slackCase,
  };
}

export function formatCloudsignPlan(item: CloudsignProcessed): string {
  if (item.skipped) return `skip ${item.skipped}`;
  const title = item.completion?.docTitle ?? '(無題)';
  const origin = item.storage?.hold
    ? 'hold(PDFなし)'
    : `${item.classify?.code ?? '-'} / ${item.storage?.origin.folderId ?? '-'}`;
  const biz = item.storage?.business.store
    ? item.storage.business.pNo
    : (item.storage?.business.skipReason ?? '-');
  const who =
    item.match?.clientName ?? item.completion?.primaryCounterparty?.name ?? '-';
  const persist = item.persistSkipped ? ` persist=${item.persistSkipped}` : '';
  return (
    `[${item.slackCase}] ${title} / ${who}\n` +
    `    原本: ${origin}\n` +
    `    事業: ${biz}（${item.match?.status}/${item.match?.reason}）\n` +
    `    key: ${item.docKey}${persist}`
  );
}

export function formatCloudsignSlack(
  rows: CloudsignProcessed[],
  mode: 'plan' | 'stored' = 'stored',
): string {
  const items = rows.filter((r) => !r.skipped);
  if (items.length === 0) return '📄 法務AG 締結後\n対象なし';
  const lines = items.map((r) => {
    const title = r.completion?.docTitle ?? '(無題)';
    const who = r.match?.clientName ?? r.completion?.primaryCounterparty?.name ?? '-';
    const drive = r.stored?.originDrive
      ? ' / Drive格納済'
      : r.storage?.hold
        ? ' / PDF保留'
        : '';
    return `・[${r.slackCase}] ${title} / ${who}${drive}`;
  });
  const head =
    mode === 'stored'
      ? '📄 法務AG 締結後'
      : '📄 法務AG 締結後（ドライラン・Drive未書き込み）';
  return `${head}\n${lines.join('\n')}`;
}
