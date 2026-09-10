# 法務AG（houmu）

締結後の格納・契約台帳・更新期限アラート。いま載っているのは P3（クラウドサイン締結後）の純粋ロジック4本。

```
tools/cloudsign/
  parser.ts              完了メールの構造化
  contract-classify.ts   書類名 → 契約種別
  partner-match.ts       相手方 → 取引先 P##
  drive-store.ts         原本層＋事業サイドへの格納プラン
  tool.ts                Mastra ツール（Gmail 注入は未配線）
```

Gmail / Drive / Notion / Slack の実コネクタはまだ。判断は法務AGが持ち、Communicator は起動と通知だけにする。
