import assert from 'node:assert';
import { KB } from '../data/kb.js';
import { mergeKb } from '../data/kb-store.js';
import { answerQuestion, formatQaSlack } from './answer.js';
import { decideQaTurn } from './inbound.js';
import { entryFromApproved } from './learn.js';

let passed = 0;
function check(label: string, cond: boolean) {
  if (!cond) throw new assert.AssertionError({ message: label });
  passed++;
  console.log(`✓ ${label}`);
}

const mentions = { keiri: ['UKEIRI'], houmu: ['UHOUMU'], onbo: ['UONBO'], fallback: ['UDEFAULT'] };
const asker = '社員' as const;

const known = decideQaTurn({
  message: { channel: 'C1', ts: '1.1', user: 'UASK', text: 'SVSSは何の会社ですか' },
  kb: KB,
  asker: 'ゲスト',
  mentions,
  answererIds: ['UANSWER'],
});
check('既知の質問はスレッド回答', known.kind === 'answer' && known.reply.includes('商談分析'));

const unknown = decideQaTurn({
  message: { channel: 'C1', ts: '2.2', user: 'UASK', text: '来四半期のM&A戦略は' },
  kb: KB,
  asker,
  mentions,
  answererIds: ['UANSWER'],
});
check('未知は既定メンション', unknown.kind === 'answer' && unknown.reply.includes('松清さんに伺います。') && unknown.reply.includes('<@UDEFAULT>'));
check('未知は保留する', unknown.kind === 'answer' && unknown.pending?.threadTs === '2.2');

const keiri = decideQaTurn({
  message: { channel: 'C1', ts: '3.3', user: 'UASK', text: '仕訳の締めはいつ？' },
  kb: KB,
  asker,
  mentions,
  answererIds: ['UANSWER'],
});
check('経理の未知は経理メンション', keiri.kind === 'answer' && keiri.reply.includes('<@UKEIRI>'));

const stranger = decideQaTurn({
  message: { channel: 'C1', ts: '4.4', threadTs: '2.2', user: 'UOTHER', text: '回答: 未定です' },
  kb: KB,
  pending: { channel: 'C1', threadTs: '2.2', question: '来四半期のM&A戦略は', asker },
  asker,
  mentions,
  answererIds: ['UANSWER'],
});
check('回答者以外は書かない', stranger.kind === 'rejected-learn');

const sensitive = decideQaTurn({
  message: { channel: 'C1', ts: '5.5', threadTs: '2.2', user: 'UANSWER', text: '回答: 単価は100万' },
  kb: KB,
  pending: { channel: 'C1', threadTs: '2.2', question: '来四半期のM&A戦略は', asker },
  asker,
  mentions,
  answererIds: ['UANSWER'],
});
check('機微な文面は書かない', sensitive.kind === 'rejected-learn');

const learned = decideQaTurn({
  message: {
    channel: 'C1',
    ts: '6.6',
    threadTs: '2.2',
    user: 'UANSWER',
    text: '回答: 今期は既存事業の深掘りです\n公開: BP',
  },
  kb: KB,
  pending: { channel: 'C1', threadTs: '2.2', question: '来四半期のM&A戦略は', asker },
  asker,
  mentions,
  answererIds: ['UANSWER'],
});
check('承認文面はKBになる', learned.kind === 'learned' && learned.entry.minRole === 'BP');

const entry = entryFromApproved({
  question: '来四半期のM&A戦略は',
  body: '今期は既存事業の深掘りです',
  minRole: 'BP',
});
const again = answerQuestion('来四半期のM&A戦略は', 'BP', mergeKb(KB, [entry]));
check('同じ質問は次から回答', again.outcome === '回答' && again.text.includes('既存事業'));
const guest = answerQuestion('来四半期のM&A戦略は', 'ゲスト', mergeKb(KB, [entry]));
check('公開ロール未満には出さない', guest.outcome === '拒否');

const bot = decideQaTurn({
  message: { channel: 'C1', ts: '7.7', user: 'UBOT', botId: 'B1', text: 'SVSSは何の会社ですか' },
  kb: KB,
  asker,
  mentions,
  answererIds: ['UANSWER'],
});
check('bot発言は無視', bot.kind === 'ignore');

const financeReply = formatQaSlack({
  outcome: '回答',
  question: '業績について教えて',
  asker,
  text: '直近3か月の実績です。\n\nFY2025 11月 売上高 ¥1,000',
  sourceId: 'page_finance_abc',
  sourceTitle: 'SVSS月次財務データ',
  followUp: '見込は同じ表にあります。',
  links: ['https://www.notion.so/abc'],
});
check('業績は数字と案内を残す', financeReply.includes('¥1,000') && financeReply.includes('見込は同じ表にあります。') && financeReply.includes('https://www.notion.so/abc'));

const pageReply = formatQaSlack({
  outcome: '回答',
  question: '勤怠は',
  asker,
  text: '勤怠は月末締めです。',
  sourceId: 'page_abc',
  sourceTitle: 'はじめに',
  links: ['https://www.notion.so/page'],
});
check('ページ回答は見出しにしない', pageReply.startsWith('「はじめに」に、次のようにありました。') && pageReply.includes('続きはこちらです。'));

const escalate = formatQaSlack({
  outcome: '人提案',
  question: '不明',
  asker,
  text: '私が確認できる範囲に適切な回答を見つけられないので、松清（オンボ）さんに伺います。',
  links: ['https://www.notion.so/nope'],
});
check('人への依頼文は変えない', escalate === '私が確認できる範囲に適切な回答を見つけられないので、松清（オンボ）さんに伺います。');

console.log(`\n✅ 全 ${passed} アサーション パス`);
