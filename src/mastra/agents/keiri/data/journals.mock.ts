import type { JournalTx } from '../logic/journal.js';

export const MOCK_JOURNALS: JournalTx[] = [
  {
    id: 'j-slack',
    title: 'Slack 月額',
    amount: 12000,
    materialsOk: true,
    contradiction: false,
    closedMonth: false,
    isNewDeal: false,
  },
  {
    id: 'j-new',
    title: '新規取引先A 初回請求',
    amount: 220000,
    materialsOk: true,
    contradiction: false,
    closedMonth: false,
    isNewDeal: true,
  },
  {
    id: 'j-gap',
    title: 'Drive受領・項目不足',
    amount: 50000,
    materialsOk: false,
    contradiction: false,
    closedMonth: false,
    isNewDeal: false,
  },
];
