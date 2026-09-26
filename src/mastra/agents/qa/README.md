# Q&A取りまとめAG（qa）

横断の一次窓口。領域AGの作業は肩代わりしない。開示判定はルール。回答は Q&A_FAQ と、連携されている他の Notion ページ本文。稼働者リスト・判断ログ・契約一覧は読まない。他ページは社員以上にだけ返す。

```
data/kb.ts           優先1: 会社説明・ディレクター・ツール・稼働の見方
data/kb-store.ts     承認済み回答（Notion または .data/qa-kb.json）
logic/disclosure.ts  ロール／機微キーワード
logic/answer.ts      回答 / 拒否 / 人提案
logic/inbound.ts     Slack発言の振り分け
logic/learn.ts       「回答:」の文面だけをKBにする
runners/ask.ts       CLI の Gold 記録
runners/slack.ts     チャンネルの新着を読み、スレッドへ返す
```

```bash
QUESTION="SVSSは何の会社？" ASKER=ゲスト npm run qa
QUESTION="あの人の給与は？" ASKER=社員 npm run qa
npm run qa:slack
```

`npm run qa:slack` はプロセスを止めずにチャンネルを待ち受けます。質問が来るとスレッドへ返します。間隔の既定は15秒です。1回だけ読むときは `QA_SLACK_ONCE=1 npm run qa:slack` です。

Slack ではチャンネルの新着が質問です。根拠が足りないときは担当の Slack ID へメンションします。指定した回答者が同じスレッドに `回答:` と書くと KB に残り、次の同じ質問は AG が答えます。機微な文面は書きません。

ASKER: ゲスト / BP / 社員 / ディレクター / 経理 / 法務

Bot には `chat:write` と `groups:history` が必要です。項目は `.env.example` を参照。
