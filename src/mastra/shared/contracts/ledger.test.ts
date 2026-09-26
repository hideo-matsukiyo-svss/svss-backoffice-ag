import assert from 'node:assert';
import {
  billingContractsOf,
  contractFromIntakeFile,
  contractFromSigning,
  mergeContract,
  recordsFromIntake,
  toBillingContract,
  type ContractRecord,
} from './ledger.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const signed = contractFromSigning({
  key: 'doc-1',
  title: '業務委託契約書_識学',
  clientName: '識学',
  contractType: '業務委託契約書',
  signedOn: '2026-09-01T10:00:00.000Z',
  originUrl: 'https://drive.google.com/file/d/file-1/view',
  needsReview: false,
  hasPdf: true,
});
check('締結だけでは請求に使わない', toBillingContract(signed) === undefined);
check('登録ステータスは自動登録済', signed.status === '自動登録済');
check('PDFなしは保留', contractFromSigning({ ...{
  key: 'x', title: 't', clientName: 'c', signedOn: '2026-09-01', originUrl: '', needsReview: false, hasPdf: false,
} }).status === '保留(PDF添付なし)');

const priced: ContractRecord = {
  ...signed,
  billingModel: '従量',
  unitPrice: 30000,
  unitLabel: '商談分析 1件',
  directorName: '住岡　耕平',
  amountText: '別途',
};
check('課金が揃えば請求対象', toBillingContract(priced)?.clientName === '識学');

const resent = mergeContract(priced, contractFromSigning({
  key: 'doc-1',
  title: '業務委託契約書_識学_差替',
  clientName: '識学',
  signedOn: '2026-09-20',
  originUrl: 'https://drive.google.com/file/d/file-2/view',
  needsReview: true,
  hasPdf: true,
}));
check('再締結でも契約金額の文面は残す', resent.amountText === '別途' && resent.unitPrice === 30000);
check('原本URLは新しい方', resent.originUrl.includes('file-2'));
check('自動登録済は要確認に戻さない', resent.status === '自動登録済');

const intake = recordsFromIntake([
  { id: 'a', name: '契約書.pdf', isFolder: false },
  { id: 'b', name: 'メモ.txt', isFolder: false },
]);
check('フォルダのPDFだけ要確認になる', intake.length === 1 && intake[0].status === '要確認' && intake[0].originUrl.includes('/a/'));
check('PDF以外は無視', contractFromIntakeFile({ id: 'b', name: 'メモ.txt', isFolder: false }) === undefined);
check('課金の無い行は請求に出ない', billingContractsOf([signed]).length === 0);

console.log(`\n✅ 全 ${passed} アサーション パス`);
