import assert from 'node:assert';
import { formatCloudsignPlan, processCloudsignMail } from './cloudsign-flow.js';
import { MOCK_CLOUDSIGN_MAILS } from '../data/mailbox.mock.js';
import { MOCK_PARTNERS } from '../data/partners.mock.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const imark = processCloudsignMail(MOCK_CLOUDSIGN_MAILS[0], MOCK_PARTNERS);
check('iMARKは完了として処理', !imark.skipped);
check('iMARKは未登録法人でB', imark.slackCase === 'B');
check('iMARKは覚書', imark.classify?.code === '06_覚書');

const izuoka = processCloudsignMail(MOCK_CLOUDSIGN_MAILS[1], MOCK_PARTNERS);
check('出岡は業務委託', izuoka.classify?.code === '04_業務委託契約書');
check('出岡は事業サイド対象外', izuoka.match?.status === 'not_applicable');
check('出岡は周知（格納プランあり）', izuoka.slackCase === '周知');
check('冪等キーがある', !!izuoka.docKey);
check(
  '計画に覚書とフォルダが出る',
  formatCloudsignPlan(imark).includes('06_覚書') &&
    formatCloudsignPlan(imark).includes('1QjDICElGr1BF3BDj1L3SZRIEYKT08rj3'),
);

console.log(`\n✅ 全 ${passed} アサーション パス`);
