# svss-backoffice-ag（統合モノレポ）｜構成と移行手順

バックオフィスAIエージェントを **1つのMastraモノレポ** に集約する。Communicator を共通ハブに、
各部門AG（経理・法務・人事労務・情シス・総務・財務・ナレッジ・営業/案件）をぶら下げる。
（設計: プロジェクト `基盤アーキ_ハブと将来の司令塔.md` / `Step8引き継ぎ_クラウドサイン締結後AG.md`）

## 現状（2026-09）
- ✅ 手順1: 経理AG（P1）は `src/mastra/agents/keiri/` へ移設済み
- ✅ 手順2: Notion / Gold / Silver は `shared/`。Communicator は `tick`（起動のみ）
- ✅ 手順3: 法務AG cloudsign を `agents/houmu/tools/cloudsign/` に配置
- ✅ 手順4: `src/mastra/index.ts` に経理ワークフローと `cloudsignDetectTool` を登録
- ⬜ 法務の Gmail / Drive / Notion / Slack 結線。tick への法務起動は結線後

Gold の書き込みは communicator 専有にせず `shared/gold/` に置く（各部門AGが領域を付けて呼ぶ）。

## ディレクトリ構成
```
svss-backoffice-ag/
└─ src/mastra/
   ├─ communicator/          共通ハブ（起動・通知・collect・冪等）※旧 communicator_cron / gold_writer / gold_reader を移設
   ├─ shared/                共通の型・コネクタ（Notion / Drive / Slack / Gmail クライアント）
   ├─ agents/
   │  ├─ keiri/              経理AG（旧 tokusoku-ag = 請求書督促 P1 を移設）
   │  │  └─ tools/
   │  └─ houmu/              法務AG（クラウドサイン締結後 P3）★実装済み
   │     └─ tools/cloudsign/ parser / contract-classify / partner-match / drive-store（＋各test・README・tool.ts）
   └─ index.ts               agents / workflows / tools の登録
```

## リポジトリのリネーム（tokusoku-ag → svss-backoffice-ag）
✅ GitHub 上は `svss-backoffice-ag` に変更済み（git履歴維持）。
旧URLはリダイレクトされます。
```bash
# 実施済み:
# gh repo rename svss-backoffice-ag -R hideo-matsukiyo-svss/tokusoku-ag
# git remote set-url origin https://github.com/hideo-matsukiyo-svss/svss-backoffice-ag.git
```

## 移行手順
1. ✅ 既存 tokusoku-ag（P1 請求書督促）の中身を `src/mastra/agents/keiri/` 配下へ移動。
   - 提出メール（submissions）は `agents/keiri/tools/`
   - 稼働者リストは共有マスタのため `shared/silver/`
   - ワークフロー本体 → `agents/keiri/workflows/`
2. ✅ 共通部品を切り出す：
   - Gold の冪等 I/F → `shared/gold/`（communicator は起動・通知・collect）
   - Notion クライアント → `shared/notion/`
3. ✅ `agents/houmu/`（法務AG cloudsign）を配置。
4. ✅ `src/mastra/index.ts` に各AGのツール/ワークフローを登録。

## テスト（tsx）
```bash
npm run test:houmu
# 内訳:
#   parser.test.ts             21 アサーション
#   contract-classify.test.ts  15 ケース
#   partner-match.test.ts      14 ケース
#   drive-store.test.ts        22 ケース
```

## 法務AG（houmu/cloudsign）の実装状況
- ✅ 純粋ロジック4本（parser / contract-classify / partner-match / drive-store）＝実データテスト済み
- ⬜ notion-ledger（台帳登録）/ slack-notify（周知・要確認）/ tool.ts のコネクタ結線（Gmail/Drive/Notion/Slack）
- 辞書: Google Sheet「00_取引先マスタ（採番台帳＋突合辞書）」（20_Client直下）
