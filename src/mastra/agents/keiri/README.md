# 経理AG（keiri）

請求書フォロー（P1）・請求書送付（P4）・仕訳判定・立替経費の証憑取込。判断は純ロジック。登録・送付はまだ人がやる。

```
logic/        突合・営業日・文面・送付スケジュール・仕訳判定
logic/expenses/  Drive証憑の一覧・ルール適用・仕訳候補（ドライラン）
workflows/    invoice-follow / reinstruct
runners/      invoice-send / journal（tick）と expenses の CLI
data/         提出メール・契約一覧・仕訳のモック・経費デモ
config/       経費の Drive / 会計ルールのひな形
```

- P1: `npm start`。受信は既定でモック。`INVOICE_SOURCE=gmail` で invoice@ を読む。HITL は `npm run reinstruct`
- 締めの Gold 記録は対象月につき1回
- P4: tick 内。契約は Notion の「契約書情報一覧」。課金・単価・担当の列が無い間は請求対象にしない。DB 未設定のときだけサンプル。人数は `npm run headcount`
- 仕訳: 判定のみ。Gold/Slack に残すときは `JOURNAL_TICK=1 npm start`
- 仕訳取込: `JOURNAL_INTAKE=1 npm start`。受領は `INVOICE_SOURCE=gmail`、立替は Drive 設定があるとき。本登録は Slack の「登録してよい」まで行わない。MF への接続はまだ無い
- 立替経費: 読取専用。`npm run expenses:demo`。手順は [expense-intake.md](expense-intake.md)

立替経費は tick に載せていない。MF登録・CSV出力・Drive変更はしない。
