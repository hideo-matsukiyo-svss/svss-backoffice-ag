# 法務AG / P3 — cloudsign 検知＆パース モジュール

クラウドサイン「合意締結が完了しました」メール（`support@cloudsign.jp` → legal@svss.ltd）を
検知・構造化する部分。契約種別判定・取引先突合・二重格納の**手前**までを担う。

## ファイル
| ファイル | 役割 | 依存 |
|---|---|---|
| `parser.ts` | 純粋パーサー＆種別判定（完了/却下/その他）。テスト可能な中核 | なし |
| `parser.test.ts` | 実メール由来のフィクスチャで検証（21アサーション） | `node:assert` |
| `tool.ts` | Mastraツール本体（Gmail検知→パース）。`GmailClient` を注入して使う | `@mastra/core`, `zod`, `parser.ts` |

## テスト実行
```bash
npx tsx parser.test.ts   # → ✅ 全 21 アサーション パス
```
フィクスチャは実際の完了メール（iMARK覚書=法人／出岡=個人フリーランス／柳井=却下／Techtical=添付なし）から作成。

## 完了メールの構造（パーサーが前提にする定型）
```
タイトル：
<書類名>                         ← docTitle（契約種別・取引先の手がかり）

書類の送信者：
SVSS法務担当様（SVSS株式会社）
legal@svss.ltd                   ← 常に自社（突合から除外）

書類の受信者1：
<氏名>様
<メールアドレス>                  ← ★相手方ドメイン＝突合の主キー
```
- 件名 `「<書類名>」の合意締結が完了しました` からも docTitle を補完（本文が旧形式でも拾える）。
- `却下されました` は種別=rejected で除外。別送信者は other で除外。
- 本文に「添付されていません」があれば `attachmentMissingNotice=true` / `hasPdf=false` → 格納保留（Slack D）。

## 出力（CloudSignCompletion 抜粋）
- `docTitle` … 契約種別判定（次ツール `contract-classify`）へ
- `primaryCounterparty.domain` / `.company` … 取引先突合（次ツール `partner-match`）へ
- `signedAt` … Notion台帳「締結日」
- `hasPdf` / `attachmentMissingNotice` … PDF取得・保留判定
- `docKey()` … 冪等キー（判断層Notion Goldでupsert）

## 実装時の配線メモ
1. `GmailClient` を SVSS の Gmail 接続で実装（サービスアカウント＋ドメイン委任 or 当該MBのOAuth）。`search()` はメッセージID配列、`getMessage()` は本文プレーンテキスト＋添付メタを返す。
2. `tool.ts` の `mastra.gmail` 注入部分は、実際の runtimeContext / DI に合わせて差し替え。
3. import のパス拡張子（`./parser.ts`）は tsx / Node ESM 前提。バンドラ構成なら拡張子を調整。

## ツールの進捗（同フォルダ）
- ✅ `parser.ts` … 完了メール検知・本文パース（テスト済）
- ✅ `contract-classify.ts` … docTitle → 契約種別（優先順キーワード）→ 原本層フォルダID（テスト済）
- ✅ `partner-match.ts` … 相手方ドメイン/社名 → 取引先マスタ突合 → P##（テスト済）
- ✅ `drive-store.ts` … 二重格納（原本層＋事業サイド。20_Contract自動作成・命名衝突回避。テスト済）
- ⬜ `notion-ledger.ts` … 契約台帳へ登録（判定結果→行データのマッピング）
- ⬜ `slack-notify.ts` … 周知／要確認（A〜D）
- ⬜ `tool.ts` 各コネクタ結線（GmailClient / DriveClient / Notion / Slack）

### DriveClient の実装メモ（drive-store.ts）
Google Drive コネクタで注入する:
- `listChildren(folderId)` → `search_files`（`parentId = '...'`）。mimeType が `application/vnd.google-apps.folder` を isFolder に。
- `createFolder(name, parentId)` → `create_file`（mimeType=folder）。
- `uploadPdf(name, parentId, content)` → `create_file`（contentMimeType=`application/pdf`, base64Content, parentId）。返り値の viewUrl を webViewLink に。
（設計は プロジェクトの `Step8引き継ぎ_クラウドサイン締結後AG.md` を参照）
