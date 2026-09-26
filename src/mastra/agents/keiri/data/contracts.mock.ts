// UC-P4 請求書送付のモック契約一覧。実データは契約マスタ／Drive に差し替える。

import type { BillingContract } from '../logic/invoice-send.js';

export const MOCK_CONTRACTS: BillingContract[] = [
  {
    id: 'c-shikigaku',
    clientName: '識学',
    directorName: '住岡　耕平',
    directorEmail: 'kohei_sumioka@svss.ltd',
    billingModel: '従量',
    unitPrice: 30000,
    unitLabel: '商談分析 1件',
  },
  {
    id: 'c-ca',
    clientName: 'サイバーエージェント',
    directorName: '住岡　耕平',
    directorEmail: 'kohei_sumioka@svss.ltd',
    billingModel: '従量',
    unitPrice: 30000,
    unitLabel: '商談分析 1件',
  },
  {
    id: 'c-nulab',
    clientName: 'nulab',
    directorName: '石田　哲大',
    directorEmail: 'tetsuhiro_ishida@svss.ltd',
    billingModel: '定額',
    unitPrice: 1500000,
    unitLabel: '月額',
  },
];

/** ディレクターからの人数回答（モック）。未回答はキー無し。 */
export const MOCK_HEADCOUNTS: Record<string, number> = {
  'c-shikigaku': 12,
  // c-ca は未回答 → リマインド／エスカレ対象
};
