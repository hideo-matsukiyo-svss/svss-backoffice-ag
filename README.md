# バックオフィスAG基盤（Mastra）— 今はハブ / 将来は司令塔

SVSS バックオフィスを **1つの Mastra 基盤** に載せるリポジトリです。
Communicator が共通ハブになり、部門AG（経理・法務）をぶら下げます。
GitHub リポジトリは [svss-backoffice-ag](https://github.com/hideo-matsukiyo-svss/svss-backoffice-ag) です（旧 `tokusoku-ag`、履歴はそのまま）。

---

## 開発環境の全体像

```
  GitHub (コードの家)
     │
     ▼
  GitHub Codespaces（推奨）またはローカル
     │
     ▼
  Mastra Cloud（本番。あとで）
```

## はじめ方

```bash
npm install
npm start           # Communicator tick（経理フォロー＋送付＋仕訳判定＋法務締結後）
npm test            # 経理・法務・Q&A の純粋ロジック
npm run qa          # Q&A AG（QUESTION=... ASKER=...）
npm run qa:slack    # Q&A の Slack 待受（質問が来たらスレッドへ返す）
npm run cloudsign    # 法務 締結後（既定はドライラン）
npm run contract-draft
npm run expenses:demo   # 経理 立替経費（架空データ。認証不要）
npm run test:houmu
npm run dev         # Mastra Studio（http://localhost:4111）
```

別の日付で試す: `RUN_DATE=2026-09-01 npm start`

経理担当者の割り込み（HITL）:

```bash
TARGET=w003 INSTRUCTION="明日中にご送付ください" BY=松清 npm run reinstruct
```

請求書送付の人数回答:

```bash
CONTRACT=c-ca QTY=8 BY=住岡 npm run headcount
```

契約書情報一覧の確認と、締結PDFフォルダからの取込:

```bash
npm run contracts:init
CONTRACT_INTAKE_FOLDER_ID=フォルダID npm run contracts:sync-folder
```

> `npm run dev` 後、Studio で `invoiceFollowWorkflow` を選び、`{ "today": "2026-09-02" }` を渡すと UI 上で実行できます。

AIのAPIキーは不要です（判断は純ロジック）。`.env` に Notion トークンを入れると Silver／Gold に実接続します。
Slack は `.env` に `SLACK_BOT_TOKEN` を入れると `#svss_notification_backoffice_test` へ投稿します。未設定ならコンソール上のモックです。

---

## 構成（3層）

```
司令塔（まだ無い） → Communicator（ハブ） → 部門AG → ワークフロー
```

今は入口が分かれているので、Communicator は「登録された部門ワークフローを起動する」だけです。
入口が混ざる、または AG をまたぐ段取りが必要になったら、ハブにルーター／オーケストレーターを増築します。

```
src/mastra/
  communicator/     起動（tick）。判断は持たない
  shared/           Notion / Gold / Silver / Slack / 営業日
  agents/
    keiri/          経理AG（請求フォロー・送付・仕訳判定・立替経費）
    houmu/          法務AG（締結後・契約ドラフト）
    qa/             Q&A取りまとめAG（開示制御・KB）
  index.ts          Studio への登録
src/run.ts          npm start = Communicator tick
src/qa.ts           npm run qa
src/cloudsign.ts    npm run cloudsign
src/contract-draft.ts
```

部門AGの空フォルダ（財務・人事・情シス…）は、実体が来てから足します。

法務の純粋ロジックを試す:

```bash
npm run test:houmu
```

---

## どこを触ればいい？（経理の陣地）

| ファイル | 何を決める |
|---|---|
| `src/mastra/agents/keiri/logic/schedule.ts` | 何営業日に初回／リマインド／締めするか |
| `src/mastra/agents/keiri/logic/reconcile.ts` | 未提出／提出済み／要確認の線引き |
| `src/mastra/agents/keiri/logic/message.ts` | 督促メールの文面 |
| `src/mastra/agents/keiri/data/submissions.mock.ts` | 試すためのダミー受信メール |
| `src/mastra/shared/silver/workers.mock.ts` | 試すためのダミー稼働者リスト |

数字や文言を書き換えて `npm start` すれば、すぐ結果が変わります。

---

## 仕組み（経理AG / 請求書フォロー）

```
稼働者リスト × 受信メールを突合 → 4分類
  → 営業日ステージを決める → 未提出者への下書き
  → Gold に冪等記録（二重督促防止）＋ Silver へ書き戻し
```

- **機械判定**（突合・段階）は AI を使わない。毎回同じ結果。
- 送信そのものは**やらない**。人が見てから送る前提の下書きです。
- Communicator は「回す」だけ。督促すべきかの判断は経理AGが持ちます。

---

## 次の一歩

1. `.env` に Google ドメイン委任を入れ、`CLOUDSIGN_SOURCE=gmail` で締結後を実メール確認する
2. 計画が妥当なら `CLOUDSIGN_DRIVE_WRITE=1`（本番 Drive）。契約台帳 Notion はまだ
3. `INVOICE_SOURCE=gmail` と `INVOICE_GMAIL_IMPERSONATE=受信するユーザー` で、グループ invoice@ 宛の提出メールを実読取する（委任はユーザー。グループアドレスは委任できない）
4. Q&A は `npm run qa:slack`。回答者IDとメンション先を `.env` に入れる
5. MF `postJournals` は仕訳判定が安定してから
