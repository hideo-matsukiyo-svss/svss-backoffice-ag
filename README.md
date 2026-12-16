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
npm start           # Communicator tick（請求書送付＋仕訳判定＋契約PDF取込）
npm test            # 経理・法務・Q&A の純粋ロジック
npm run qa          # Q&A AG（QUESTION=... ASKER=...）
npm run qa:slack    # Q&A の Slack 待受（質問が来たらスレッドへ返す）
npm run contract-draft
npm run expenses:demo   # 経理 立替経費（架空データ。認証不要）
npm run test:houmu
npm run dev         # Mastra Studio（http://localhost:4111）
```

別の日付で試す: `RUN_DATE=2026-09-01 npm start`

請求書送付の人数回答:

```bash
CONTRACT=c-ca QTY=8 BY=住岡 npm run headcount
```

契約書情報一覧の確認と、締結PDFフォルダからの取込:

```bash
npm run contracts:init
CONTRACT_INTAKE_FOLDER_ID=フォルダID npm run contracts:sync-folder
```

AIのAPIキーは不要です（判断は純ロジック）。`.env` に Notion トークンを入れると Gold・契約書情報一覧に実接続します。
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
  shared/           Notion / Gold / Slack / Google / 営業日
  agents/
    keiri/          経理AG（受領請求書の確認・請求送付・仕訳・立替経費）
    houmu/          法務AG（契約ドラフト）
    qa/             Q&A取りまとめAG（開示制御・KB）
  index.ts          Studio への登録
src/run.ts          npm start = Communicator tick
src/qa.ts           npm run qa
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
| `src/mastra/agents/keiri/logic/receipt/slots.ts` | 受領請求書の確認枠（第1営業日12:00・16:00、第2営業日9:00） |
| `src/mastra/agents/keiri/logic/receipt/calendar.ts` | 会社の休日（確定した年だけ。未確定の年は保留） |
| `src/mastra/agents/keiri/logic/receipt/reconcile.ts` | 受領済み／未着／要確認などの線引き、再送の重複防止 |
| `src/mastra/agents/keiri/logic/receipt/drafts.ts` | 受領返信と督促の文面（手順書の定型文） |

文言や線引きを変えたら `npm run test:keiri` で確かめます。

---

## 仕組み（経理AG / 受領請求書の確認）

Notion「受領請求書の保管・未着確認」§1〜3 に合わせる。

```
確認枠（第1営業日12:00・16:00、第2営業日9:00 / 前月計上分の差分）
  → 受領（原本・請求番号・計上月）と契約・計上済みを照合
  → 未計上候補の一覧 ＋ 期限が来た未着分の督促下書き
```

- **機械判定**は AI を使わない。取得できない経路があれば「要確認」にして未着と断定しない。
- 受領返信・督促は**下書きまで**。送信・MF登録・振込はしない。
- 督促下書きは作る直前に取り直して照合する。返信・保留・発行通知のみ・既存の下書きがあれば作らない。
- 第1営業日18:00の社内未着報告は別枠。督促案は重ねない。
- 実データの接続と定期実行への登録はまだ（`runners/receipt-check.ts` は取得元を注入して動く）。

---

## 次の一歩

1. 受領請求書の確認に、契約書一覧（支払側）・Gmail・Drive・MF の実データをつなぐ。2027年の会社の休日を登録する
2. Q&A は `npm run qa:slack`。回答者IDとメンション先を `.env` に入れる
3. MF `postJournals` は仕訳判定が安定してから
