import { rowToRecord, type PartnerRecord } from '../tools/cloudsign/partner-match.js';

export const MOCK_PARTNERS: PartnerRecord[] = [
  rowToRecord({
    pNo: 'P10',
    name: 'トラスティパートナーズ',
    aliases: 'トラスティーパートナーズ, Trusty Partners',
    domains: 'trusty-partners.co.jp',
    target: '○',
  }),
  rowToRecord({
    pNo: 'P00',
    name: 'sessioninc',
    domains: 'sessioninc.jp',
    target: '—',
  }),
];
