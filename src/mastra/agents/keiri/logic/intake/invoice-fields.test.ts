import assert from 'node:assert/strict';
import test from 'node:test';
import { readInvoiceFields } from './invoice-fields.js';

const sample = `
請求書
登録番号 T1234567890123
請求日 2026年7月31日
お支払期限 2026年8月31日
摘要 7月分 業務委託料
数量 1 単価 100,000
ご請求金額 110,000円
`;

test('請求日・税込金額・摘要・適格番号を読む', () => {
  const reading = readInvoiceFields(sample);
  assert.equal(reading.date, '2026-07-31');
  assert.equal(reading.amount, 110000);
  assert.equal(reading.description, '7月分業務委託料');
  assert.equal(reading.qualified, 'あり');
  assert.equal(reading.qualifiedNumber, 'T1234567890123');
});

test('支払期限だけを取引日にしない', () => {
  const reading = readInvoiceFields('お支払期限 2026年8月31日\n発行日：2026/07/15\n合計 50,000円');
  assert.equal(reading.date, '2026-07-15');
  assert.equal(reading.amount, 50000);
});

test('適格番号が無ければなし、文字が無ければ不明', () => {
  assert.equal(readInvoiceFields('請求日 2026年1月1日\nご請求金額 1,000円').qualified, 'なし');
  const empty = readInvoiceFields('   ');
  assert.equal(empty.qualified, '不明');
  assert.equal(empty.date, undefined);
  assert.equal(empty.amount, undefined);
});

test('登録番号の数字を金額にしない', () => {
  const reading = readInvoiceFields('登録番号 T1234567890123\n件名：コンサルティング');
  assert.equal(reading.amount, undefined);
  assert.equal(reading.description, 'コンサルティング');
  assert.equal(reading.qualifiedNumber, 'T1234567890123');
});

test('一文字ずつ離れた摘要はつなぐ', () => {
  assert.equal(readInvoiceFields('摘 要 業 務 委 託 料').description, '業務委託料');
});

test('件名の次の行は摘要に入れない', () => {
  const reading = readInvoiceFields('件名： 2026年7月分 業務委託料\nご請求金額 550,000円');
  assert.equal(reading.description, '2026年7月分業務委託料');
  assert.equal(reading.amount, 550000);
});
