# 経理AG（keiri）

請求書発行フォロー・入金消込・督促・支払など。いま動いているのは P1（請求書フォロー）。

```
logic/        突合・営業日ステージ・文面（ルールを書く場所）
workflows/    invoice-follow / reinstruct
tools/        提出メール取得、Gold への経理マッピング
```

稼働者リストの読み書きは `shared/silver/`。Gold の汎用 writer は `shared/gold/`。
