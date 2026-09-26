# Communicator（共通ハブ）

起動・通知・collect・冪等を担う共通基盤。判断は持たない。

- 今: `tick.ts` が経理（フォロー／送付／仕訳判定）と法務（締結後）を起動し、新規記録分を Slack 通知する
- 締結後の単体確認: `npm run cloudsign`（既定はドライラン。`CLOUDSIGN_DRIVE_WRITE=1` で Drive）
- Q&A・契約ドラフトは別入口（`npm run qa` / `npm run contract-draft`）
- P1 の宛先: `#svss_notification_backoffice_test` (`C0APBUE0ZC0`)
- 将来: 入口ルーター / オーケストレーターをここに増築
- Gold の書き込みI/Fは `shared/gold/`（各部門AGが領域を付けて呼ぶ）
