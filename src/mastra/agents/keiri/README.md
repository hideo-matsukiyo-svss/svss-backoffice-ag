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
- 仕訳取込: `JOURNAL_INTAKE=1 npm start`。受領は `INVOICE_SOURCE=gmail`、立替は Drive 設定があるとき。摘要から科目を見込み、未払費用の補助科目が一人に定まり、日付と金額があるとき確認依頼を出す。本登録は「登録してよい」のあと。`MF_API_KEY` と `MF_OFFICE_CODE` で科目IDを取る
- 連携明細（バクラク・GMO）: `npm run bank-feed`。毎朝9時に launchd で起動（[ops/launchd](../../../../ops/launchd/)）。MFの未仕訳明細のうち新しく入ったものに、同じ口座・同じ取引内容（無ければ同じ取引先）の過去仕訳でいちばん多い相手科目を仕訳案として付ける。MFの画面の仕訳案はAPIで取れない
  - これまでと同じ取引（取引内容が同じ前例が2件以上、9割以上が同じ科目）は確認なしでMFの明細仕訳化で登録し、まとめで報告する
  - それ以外は仕訳確認チャンネルにまとめ、スレッドの「登録してよい」「登録してよい 1 3」「保留 2」で登録する。返信は次の起動で読む
  - 初回はいまある未仕訳を基準にして通知しない（`BANK_FEED_BACKFILL=1` で含める）
- 立替経費: 読取専用。`npm run expenses:demo`。手順は [expense-intake.md](expense-intake.md)

立替経費は tick に載せていない。MF登録・CSV出力・Drive変更はしない。
