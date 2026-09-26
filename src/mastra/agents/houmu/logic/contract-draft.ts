// UC-P3 契約書ドラフト。自社3種はルールで埋める。他社ひな形の懸念は兆候リスト（LLM前の規則）。

export type ContractService = '商談分析' | 'Nulab' | 'Do3';

export type ContractTerms = {
  clientName: string;
  period: string;
  amountYen: number;
  extra?: string;
};

export type DraftResult = {
  service: ContractService;
  okToShare: boolean;
  body: string;
  concerns: string[];
  mention: string;
};

const TEMPLATES: Record<ContractService, string> = {
  商談分析:
    '業務委託契約書（商談分析）\n相手方: {{client}}\n期間: {{period}}\n報酬: ¥{{amount}}\n{{extra}}\n※SVSS自社ひな形。条項の採否は法務担当が決める。',
  Nulab:
    '業務委託契約書（Nulab）\n相手方: {{client}}\n期間: {{period}}\n報酬: ¥{{amount}}\n{{extra}}\n※SVSS自社ひな形。条項の採否は法務担当が決める。',
  Do3:
    '業務委託契約書（Do3）\n相手方: {{client}}\n期間: {{period}}\n報酬: ¥{{amount}}\n{{extra}}\n※SVSS自社ひな形。条項の採否は法務担当が決める。',
};

function fill(tpl: string, terms: ContractTerms): string {
  return tpl
    .replace('{{client}}', terms.clientName)
    .replace('{{period}}', terms.period)
    .replace('{{amount}}', terms.amountYen.toLocaleString())
    .replace('{{extra}}', terms.extra?.trim() ? `特記: ${terms.extra.trim()}` : '');
}

/** 他社ひな形テキストから機械的に拾う懸念。LLMの前段。 */
export function scanOtherPartyConcerns(text: string): string[] {
  const concerns: string[] = [];
  if (!/反社会的|反社/.test(text)) concerns.push('反社条項が見当たらない');
  const pay = text.match(/支払[^\d]{0,8}(\d+)\s*日/);
  if (pay && Number(pay[1]) > 60) concerns.push(`支払サイトが${pay[1]}日（60日超）`);
  if (/自動更新/.test(text) && !/解約/.test(text)) concerns.push('自動更新があるが解約条件が不明');
  if (concerns.length === 0) concerns.push('自社ひな形との差分は目視確認が必要');
  return concerns;
}

export function draftOwnTemplate(service: ContractService, terms: ContractTerms): DraftResult {
  const body = fill(TEMPLATES[service], terms);
  return {
    service,
    okToShare: false,
    body,
    concerns: [],
    mention: '法務担当へ確認依頼（自社ひな形）。OKになるまでSalesへ共有しない。',
  };
}

export function draftOtherParty(
  service: ContractService,
  terms: ContractTerms,
  otherText: string,
): DraftResult {
  const own = fill(TEMPLATES[service], terms);
  const concerns = scanOtherPartyConcerns(otherText);
  return {
    service,
    okToShare: false,
    body: `${own}\n\n--- 他社ひな形メモ ---\n${otherText.slice(0, 800)}`,
    concerns,
    mention: `法務担当へ確認依頼（他社ひな形・例外）。懸念: ${concerns.join(' / ')}`,
  };
}

export function formatDraftSlack(d: DraftResult): string {
  const concern = d.concerns.length ? `\n懸念:\n${d.concerns.map((c) => `・${c}`).join('\n')}` : '';
  return `⚖️ 法務AG 契約書ドラフト（${d.service}）\n${d.mention}${concern}\n※Drive格納・Sales共有はOK後。`;
}
