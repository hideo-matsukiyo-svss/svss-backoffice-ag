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
npm start           # Communicator が1回 tick（今は経理AGの請求フォロー）
npm run test:houmu  # 法務AG cloudsign の純粋ロジックテスト
npm run dev         # Mastra Studio（http://localhost:4111）
```

別の日付で試す: `RUN_DATE=2026-09-01 npm start`

経理担当者の割り込み（HITL）:

```bash
TARGET=w003 INSTRUCTION="明日中にご送付ください" BY=松清 npm run reinstruct
```

> `npm run dev` 後、Studio で `invoiceFollowWorkflow` を選び、`{ "today": "2026-09-02" }` を渡すと UI 上で実行できます。

AIのAPIキーは不要です（判断は純ロジック）。`.env` に Notion トークンを入れると Silver／Gold に実接続します。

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
  shared/           Notion / Gold / Silver（稼働者リスト）/ 営業日
  agents/
    keiri/          経理AG（P1 請求書フォロー）
      logic/        突合・営業日ステージ・文面 ★ルールを書く場所
      workflows/    invoice-follow / reinstruct
      tools/        提出メール取得、Gold への経理マッピング
    houmu/          法務AG（P3 クラウドサイン締結後）
      tools/cloudsign/  parser / classify / partner-match / drive-store
  index.ts          Studio への登録
src/run.ts          npm start = Communicator tick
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

1. 法務の Gmail / Drive / Notion / Slack を結線し、Communicator tick に法務を足す
2. 提出メールを invoice@svss.ltd（Gmail）実データに差し替える
3. 要確認を Slack 通知する
