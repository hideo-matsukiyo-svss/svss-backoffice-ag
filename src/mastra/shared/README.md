# shared

共通の型・コネクタを集約する。各部門AGから使う。判断ルールは置かない。

```
notion/     Notion クライアント
gold/       判断ログの冪等書き込み
silver/     稼働者リスト（社員・BP DB）
slack/      Slack 投稿（chat.postMessage）
google/     Gmail / Drive / Sheets（ドメイン委任 JWT。未設定なら使わない）
holidays.ts / businessDays.ts
```

Google は `GOOGLE_APPLICATION_CREDENTIALS` と `GOOGLE_IMPERSONATE` があるときだけ実接続する。
