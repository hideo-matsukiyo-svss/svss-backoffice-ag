# Communicator（共通ハブ）

通知を担う共通基盤。判断は持たない。

- `notify.ts`: 部門AGが送ってよいとした文面だけ Slack に通知する
- 通知の宛先: `#svss_notification_backoffice_test` (`C0APBUE0ZC0`)
- 入口は `npm run keiri:slack`（単体の連携明細は `npm run bank-feed`）。定期起動の tick は、担当業務を別基盤（スサノオ）に寄せたため廃止した
