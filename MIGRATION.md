# svss-backoffice-ag｜構成と移設状況

バックオフィスAIを **1つの Mastra モノレポ** に集約する。Communicator がハブ、部門AGをぶら下げる。

## いまの状態（2026-09-17）

| 項目 | 状態 |
|---|---|
| コード構成（keiri / houmu / qa / shared / communicator） | ✅ 済 |
| GitHub リポジトリ名 `svss-backoffice-ag` | ✅ 済（履歴維持。旧 `tokusoku-ag` はリダイレクト） |
| origin URL | ✅ `https://github.com/hideo-matsukiyo-svss/svss-backoffice-ag.git` |
| ローカルフォルダ名 | ✅ `Projects/backoffice-ai/svss-backoffice-ag` |
| GitHub 組織アカウントへ移管 | ⬜ 個人 `hideo-matsukiyo-svss` のまま。**公開リポジトリ** |
| Downloads の骨格 zip | 使わない。本番は上記 Git リポジトリ |

実施済み:

```bash
# gh repo rename svss-backoffice-ag -R hideo-matsukiyo-svss/tokusoku-ag
# git remote set-url origin https://github.com/hideo-matsukiyo-svss/svss-backoffice-ag.git
```

## ディレクトリ構成

```
svss-backoffice-ag/
└─ src/mastra/
   ├─ communicator/     tick・通知。判断は持たない
   ├─ shared/           Notion / Gold / Silver / Slack / 営業日
   ├─ agents/
   │  ├─ keiri/         経理（請求フォロー・送付・仕訳判定・立替経費）
   │  ├─ houmu/         法務（締結後・契約ドラフト）
   │  └─ qa/            Q&A取りまとめ
   └─ index.ts
```

Gold は communicator 専有にせず `shared/gold/`（各AGが領域を付けて書く）。

## 残作業

### 1. ローカルフォルダ名

✅ `~/Projects/backoffice-ai/svss-backoffice-ag`（2026-09-17）。Cursor は新しいパスで開き直す。

### 2. GitHub 組織へ移管（実トークン運用の前に）

個人アカウントの **public** のままなので、組織と可視性を先に決める。

```bash
# 例（組織名が決まってから）
gh repo transfer <ORG>/svss-backoffice-ag --yes
git remote set-url origin https://github.com/<ORG>/svss-backoffice-ag.git
```

移管後に private にするかは組織の方針。`.env` は Git 対象外のまま。

### 3. 未コミットの実装

ハブ化コミット `51ff0ea` のあと、Slack 通知・請求送付・仕訳判定・Q&A・契約ドラフトがワーキングツリーにある。コミット／push は明示があったときにする。

## テスト

```bash
npm test
# keiri: 営業日・送付・仕訳・notify
# houmu: parser / classify / partner-match / drive-store / 締結フロー / ドラフト
# qa: 開示・回答・拒否・人提案
```
