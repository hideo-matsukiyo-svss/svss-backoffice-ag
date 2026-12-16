# バックオフィスAG基盤（Mastra）

SVSS バックオフィスの AG を **1つの Mastra 基盤** に載せるリポジトリです。
GitHub リポジトリは [svss-backoffice-ag](https://github.com/hideo-matsukiyo-svss/svss-backoffice-ag) です（旧 `tokusoku-ag`、履歴はそのまま）。

受領請求書・立替経費・請求書送付・契約書の保管・議事録などの定常業務は、別基盤（スサノオ）の実行タスクが担当します。台帳は Notion「実行タスク｜スケジュール・イベント」、手順の正本は Notion「業務マニュアル｜正本」です。このリポジトリには、スサノオと重ならない機能だけを置きます。

---

## 機能

| 機能 | 起動 | 状態 |
|---|---|---|
| 経理: 仕訳確認の常駐（Slackのスレッド返信で直してMFに登録） | `npm run keiri:slack`（launchd） | 稼働中 |
| 経理: 連携明細（バクラク・GMO）の仕訳案と自動登録 | 常駐の中で毎朝。単体は `npm run bank-feed` | 稼働中 |
| Q&A: 社内Q&A（開示判定、Q&A_FAQ と Notion 本文から回答） | `npm run qa:slack` / `npm run qa` | 手動 |
| 法務: 契約書ドラフト | `npm run contract-draft` | 手動 |

## はじめ方

```bash
npm install
npm test            # 経理・法務・Q&A のロジック
npm run keiri:slack # 経理AG 常駐（KEIRI_SLACK_ONCE=1 で1回だけ）
npm run qa:slack    # Q&A の Slack 待受
QUESTION="SVSSは何の会社？" ASKER=ゲスト npm run qa
npm run contract-draft
npm run dev         # Mastra Studio（http://localhost:4111）
```

設定は `.env.example` を参照。`.env` は Git 対象外です。

---

## 構成

```
src/mastra/
  communicator/     Slack 通知。判断は持たない
  shared/           Notion / Gold / Slack / Google(Gmail)
  agents/
    keiri/          経理AG（仕訳確認の常駐・連携明細）
    houmu/          法務AG（契約ドラフト）
    qa/             Q&A取りまとめAG（開示制御・KB）
  index.ts          Studio への登録
src/keiri-slack.ts  npm run keiri:slack
src/bank-feed.ts    npm run bank-feed
src/qa.ts / qa-slack.ts
src/contract-draft.ts
ops/launchd/        経理AG 常駐の launchd 設定
```
