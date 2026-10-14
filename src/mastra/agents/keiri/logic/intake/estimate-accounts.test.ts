import assert from 'node:assert/strict';
import test from 'node:test';
import { draftFromGuess, guessAccounts, matchSubAccount, type AccountMaster } from './estimate-accounts.js';

const subs = [
  { name: '岡田晃治', id: 'okada' },
  { name: '原田', id: 'hara' },
  { name: '原田 真之', id: 'harada' },
];

const master: AccountMaster = {
  accounts: [
    { name: '業務委託料', id: 'gyomu', subAccounts: [] },
    { name: '通信費', id: 'tsushin', subAccounts: [] },
    { name: '未払費用', id: 'miharai', subAccounts: subs },
  ],
  taxes: [
    { name: '課税仕入 10%', id: 'tax-in' },
    { name: '対象外', id: 'tax-out' },
  ],
};

test('業務委託の請求は業務委託料と未払費用の相手先になる', () => {
  const guess = guessAccounts({
    description: '2026年7月分業務委託料',
    fileLabel: '請求書_2026年7月分_岡田晃治.pdf',
    subAccounts: subs,
  });
  assert.equal(guess?.debitAccount, '業務委託料');
  assert.equal(guess?.creditAccount, '未払費用');
  assert.equal(guess?.subAccount?.id, 'okada');
  const draft = draftFromGuess({
    guess: guess!,
    master,
    transactionDate: '2026-07-31',
    amount: 550000,
    remark: '2026年7月分業務委託料',
    qualified: 'あり',
  });
  assert.equal(draft?.debit.accountId, 'gyomu');
  assert.equal(draft?.debit.invoiceKind, 'INVOICE_KIND_QUALIFIED');
  assert.equal(draft?.credit.subAccountId, 'okada');
  assert.equal(draft?.credit.invoiceKind, 'INVOICE_KIND_NOT_TARGET');
});

test('長い補助科目を優先し、同じ長さが二つなら決めない', () => {
  assert.equal(matchSubAccount(subs, '原田 真之 分').picked?.id, 'harada');
  const both = matchSubAccount([
    { name: '山田', id: 'a' },
    { name: '佐藤', id: 'b' },
  ], '山田と佐藤');
  assert.deepEqual(both.ambiguous, ['山田', '佐藤']);
  assert.equal(both.picked, undefined);
});

test('摘要に科目の手がかりが無ければ推定しない', () => {
  assert.equal(guessAccounts({ description: 'お品代', fileLabel: '請求書.pdf', subAccounts: subs }), undefined);
});

test('適格番号が不明なときは仕訳にしない', () => {
  const guess = guessAccounts({
    description: '業務委託',
    fileLabel: '岡田晃治.pdf',
    subAccounts: subs,
  });
  assert.equal(draftFromGuess({
    guess: guess!,
    master,
    transactionDate: '2026-07-31',
    amount: 1000,
    remark: '業務委託',
    qualified: '不明',
  }), undefined);
});
