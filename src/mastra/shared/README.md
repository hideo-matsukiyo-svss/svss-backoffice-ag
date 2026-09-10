# shared

共通の型・コネクタを集約する。各部門AGから使う。判断ルールは置かない。

```
notion/     Notion クライアント
gold/       判断ログの冪等書き込み
silver/     稼働者リスト（社員・BP DB）
holidays.ts / businessDays.ts
```

Drive / Slack / Gmail のクライアントも、実接続するときにここに足す。
