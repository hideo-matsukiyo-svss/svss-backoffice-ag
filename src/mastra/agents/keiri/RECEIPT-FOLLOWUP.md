# 受領予定と督促下書きの照合プレビュー

この入口は経理手順書にある第1営業日12:00・16:00／第2営業日9:00（JST）に前月計上分の下書き案を出す。第1営業日18:00の既存社内報告やGmail受領運用は改変しない。枠外でも既存下書きの停止判定を確認できる。ネットワーク接続、Gmail等への下書き保存、外部送信、MF登録／振込、定期起動は行わない。

`node --import tsx src/mastra/agents/keiri/runners/receipt-followup-preview.ts --help`

- `--snapshot` と `--recheck` は、別々に取得した初回と再照合のJSON。取得ごとに異なる snapshotId と経路単位の時刻を記録する。複製ではなく、直前に**Notionの受領予定・保留・下書き案件、Gmailの受領/通知/返答、Driveの原本参照、MF計上証跡**を再確認して作る。入力はリポジトリに保管しない。出力も権限下で扱う。宛先は確認済みのみ。
- 受領予定の登録先は利用環境の社内台帳（試験準備・本番未接続）。`accrualMonth` は YYYY-MM、`expected` は vendorKey、vendorName、accrualMonth、mode（external・internal・not_required）、ruleRef（提出合意等）、dueAt（JST YYYY-MM-DD HH:mm）、任意の amount（円）、contact（addressee・email）。同一の月・取引先の予定を1件にする。複数請求の特例は今は人が確認。
- `sources` は notion・gmail・drive・mf それぞれに status（complete・incomplete）、checkedAt（JST YYYY-MM-DD HH:mm）、records。全対象を取得できなければ incomplete にし、空の complete で代用しない。records は evidenceId、vendorKey、accrualMonth、kind（invoice_pdf・invoice_notice・reply・hold・booked・draft_exists）、任意の amount。vendorKey/月が確定しないものを推測で埋めない。PDFは原本確認済みだけ。メール通知やファイル名だけで原本・計上扱いしない。以前に18:00枠で案を作成した場合は draft_exists を渡す。
- `--ledger` は前回出力の ledger 部分。受領・返信・保留・証跡不足や予定変更により停止した案は勝手に再開しない。再開には正本での意図確認が必要。再照合不可の出力では既存案も使用しない。外部に保存した文章の削除・変更はこの入口の対象外。
- `--calendar` は会社承認済み休日の年別オブジェクト。未確定年は既存どおり保留。既存ソース連携・認証、承認済み予定一覧、既存下書きの照合、確実な永続化・本番切替の確認は未接続。稼働中のツールを置換しない。
