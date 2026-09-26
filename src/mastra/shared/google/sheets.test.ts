import assert from 'node:assert';
import { indexPartnerHeaders, parsePartnerSheet } from './sheets.js';

let passed = 0;
function check(label: string, cond: boolean, extra?: unknown) {
  if (!cond) {
    console.error(`✗ ${label}`, extra ?? '');
    throw new assert.AssertionError({ message: label });
  }
  console.log(`✓ ${label}`);
  passed++;
}

const idx = indexPartnerHeaders(['P番号', '名称', '別名', 'ドメイン', '部署条件', '対象']);
check('ヘッダ対応', !!idx && idx.pNo === 0 && idx.name === 1 && idx.domains === 3, idx);

const rows = parsePartnerSheet([
  ['P番号', '名称', '別名', 'ドメイン', '部署条件', '対象'],
  ['P10', 'トラスティパートナーズ', 'Trusty', 'trusty-partners.co.jp', '', '○'],
  ['', '', '', '', '', ''],
  ['P00', 'sessioninc', '', 'sessioninc.jp', '', '—'],
]);
check('2件', rows.length === 2);
check('P10', rows[0].pNo === 'P10' && rows[0].target === '○');
check('空行スキップ', rows[1].pNo === 'P00');

const positional = parsePartnerSheet([
  ['P11', '識学', '', 'shikigaku.jp', '', '○'],
]);
check('ヘッダなし位置決め', positional[0].name === '識学' && positional[0].domains === 'shikigaku.jp');

console.log(`\n✅ 全 ${passed} アサーション パス`);
