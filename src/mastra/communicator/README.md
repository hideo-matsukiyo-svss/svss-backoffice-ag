# Communicator（共通ハブ）

起動・通知・collect・冪等を担う共通基盤。判断は持たない。

- 今: `tick.ts` が経理（請求書送付／仕訳判定）と契約PDFの取込を起動し、部門AGが送ってよいとした文面だけ Slack 通知する
- Q&A・契約ドラフトは別入口（`npm run qa` / `npm run contract-draft`）
- 通知の宛先: `#svss_notification_backoffice_test` (`C0APBUE0ZC0`)
- 将来: 入口ルーター / オーケストレーターをここに増築
- Gold の書き込みI/Fは `shared/gold/`（各部門AGが領域を付けて呼ぶ）
