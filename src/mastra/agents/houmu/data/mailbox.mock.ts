import type { RawMail } from '../tools/cloudsign/parser.js';

/** モック受信箱。Gmail 結線まではこれを読む。 */
export const MOCK_CLOUDSIGN_MAILS: RawMail[] = [
  {
    sender: 'support@cloudsign.jp',
    subject: '「覚書_株式会社iMARK様_20260701 」の合意締結が完了しました',
    date: '2026-08-13T23:12:42Z',
    attachments: [{ filename: '覚書_株式会社iMARK様_20260701 .pdf', mimeType: 'application/pdf' }],
    plaintextBody: [
      'タイトル：',
      '覚書_株式会社iMARK様_20260701',
      '',
      '書類の送信者：',
      'SVSS法務担当様（SVSS株式会社）',
      'legal@svss.ltd',
      '',
      '書類の受信者1：',
      '川面 友宏様',
      'Kawatsura.tomohiro@imark-tyo.co.jp',
    ].join('\n'),
  },
  {
    sender: 'support@cloudsign.jp',
    subject: '「【SVSS】業務委託契約書_出岡英俊様」の合意締結が完了しました',
    date: '2026-07-31T09:29:41Z',
    attachments: [{ filename: '【SVSS】業務委託契約書_出岡英俊様.pdf', mimeType: 'application/pdf' }],
    plaintextBody: [
      'タイトル：',
      '【SVSS】業務委託契約書_出岡英俊様',
      '',
      '書類の送信者：',
      'SVSS法務担当様（SVSS株式会社）',
      'legal@svss.ltd',
      '',
      '書類の受信者1：',
      '出岡 英俊様',
      'izuoka@sessioninc.jp',
    ].join('\n'),
  },
];
