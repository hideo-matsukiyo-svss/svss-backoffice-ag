import assert from 'node:assert';
import { entryFromPage, excerptFor, excludedDatabaseIds, formatFinance, intranetFollowUp, intranetGuideBody, openingLine, parentDatabaseId, propertyLines, rankIntranet, topicNeedles, wantsFinance, type IntranetPage } from './notion-pages.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const excerpt = excerptFor('有給の申請先は？', [
  '会議室の予約はカレンダーです。',
  '有給は勤怠システムから申請します。',
]);
check('重なる段落を抜く', excerpt.includes('勤怠') && !excerpt.includes('会議室'));

const entry = entryFromPage({
  id: 'abc',
  title: '勤怠マニュアル',
  lines: ['有給は勤怠システムから申請します。'],
  question: '有給の申請先は？',
});
check('ページ本文を回答にする', !!entry && entry.body.includes('勤怠') && entry.minRole === '社員');

const secret = entryFromPage({
  id: 'abc',
  title: '給与',
  lines: ['給与は個別です。'],
  question: '有給の申請先は？',
});
check('機微なページは使わない', secret === undefined);

const fields = propertyLines({
  内容: { type: 'rich_text', rich_text: [{ plain_text: 'オンボーディングセッション' }] },
  対象者: { type: 'select', select: { name: 'New Joiner' } },
  チェック: { type: 'checkbox', checkbox: false },
});
check('列の文章を読む', fields.includes('オンボーディングセッション') && fields.some((line) => line.includes('New Joiner')));
check('データベース親を拾う', parentDatabaseId({ type: 'database_id', database_id: 'db1' }) === 'db1');
check('除外IDは集合', excludedDatabaseIds() instanceof Set);
check('業績の質問', wantsFinance('業績について教えて') && !wantsFinance('会社概要を教えて'));
const finance = formatFinance([
  { year: 'FY2025', month: '11月', monthOrder: 11, kind: '実績', sales: 1000, operating: 100, ordinary: 80 },
  { year: 'FY2025', month: '10月', monthOrder: 10, kind: '見込', sales: 1, operating: 1, ordinary: 1 },
]);
check('実績だけを文面にする', finance.startsWith('直近3か月の実績です。') && finance.includes('FY2025 11月') && finance.includes('¥1,000') && !finance.includes('10月'));

const needles = topicNeedles('オンボについて教えて');
check('オンボはオンボーディングも指す', needles.includes('オンボ') && needles.includes('オンボーディング'));

const onboarding: IntranetPage[] = [
  { id: 'intro', title: 'はじめに', section: '🚩 オンボーディング', tags: [] },
  { id: 'work', title: '業務遂行に必要な情報', section: '🚩 オンボーディング', tags: [] },
  { id: 'employee', title: '正社員版スターターキット', section: '🚩 オンボーディング', tags: [] },
  { id: 'partner', title: '業務委託版スターターキット', section: '🚩 オンボーディング', tags: [] },
  { id: 'old', title: 'Old ver', section: '洋介さんジャーナル', tags: [] },
];
const grouped = rankIntranet(onboarding, 'オンボについて教えて');
check('オンボは見出し配下をまとめる', grouped?.kind === 'group' && grouped.pages.length === 4 && grouped.pages.every((page) => page.title !== 'Old ver'));
const one = rankIntranet(onboarding, '正社員版スターターキットを教えて');
check('ページ名が一致すればそのページ', one?.kind === 'one' && one.page.id === 'employee');
const guide = intranetGuideBody('オンボーディング', [
  { id: 'intro', title: 'はじめに', lead: '実現したいこと' },
]);
check('案内にページのリンクを入れる', guide.includes('はじめに — 実現したいこと') && guide.includes('https://www.notion.so/intro'));
check('キットの違いを一言足す', intranetFollowUp(['正社員版スターターキット', '業務委託版スターターキット']).includes('正社員'));
check('冒頭の一文を抜く', openingLine(['実現したいこと', '人と人とのコミュニケーション摩擦を解消する'], 'はじめに').includes('実現したいこと'));

console.log(`\n✅ 全 ${passed} アサーション パス`);
