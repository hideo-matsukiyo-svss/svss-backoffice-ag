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
- 常駐: `npm run keiri:slack`。launchd で常に動かす（[ops/launchd](../../../../ops/launchd/)）。15秒ごとに仕訳確認スレッドの返信を読み、毎朝9時以降の最初の1回は連携明細も回す。返信を読むのはこのプロセスだけ（`.env` の `KEIRI_TALK=1`）
  - 決まった返事（登録してよい・保留・はい・取消）はコードで読む。それ以外は Claude（`ANTHROPIC_API_KEY`）が「どの番号を、どの科目・税区分・インボイス区分に、登録/保留/今後も」に読み替え、名前は MF のマスタにあるものだけを使う
  - 登録前の明細はその場で直す。登録済みの仕訳（連携明細の A番号・番号、受領請求書）は差分を返し、「はい」で MF の仕訳を更新する。更新後に税込合計が変わっていないか読み直す
  - 「今後も」は連携明細だけ。取引内容ごとのルールとして `.data/keiri-rules.json` に残し、次からは確認なしで登録する
- 連携明細（バクラク・GMO）: 単体なら `npm run bank-feed`。MFの未仕訳明細のうち新しく入ったものに、同じ口座・同じ取引内容（無ければ同じ取引先）の過去仕訳でいちばん多い相手科目を仕訳案として付ける。MFの画面の仕訳案はAPIで取れない
  - これまでと同じ取引（取引内容が同じ前例が2件以上、9割以上が同じ科目）は確認なしでMFの明細仕訳化で登録し、まとめで報告する
  - それ以外は仕訳確認チャンネルにまとめ、スレッドの「登録してよい」「登録してよい 1 3」「保留 2」で登録する。返信は次の起動で読む
  - 初回はいまある未仕訳を基準にして通知しない（`BANK_FEED_BACKFILL=1` で含める）
- 立替経費: 読取専用。`npm run expenses:demo`。手順は [expense-intake.md](expense-intake.md)

立替経費は tick に載せていない。MF登録・CSV出力・Drive変更はしない。
