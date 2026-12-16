# 法務AG（houmu）

契約書ドラフト作成。クラウドサイン締結後の自動格納は別の仕組みで足りたため廃止した。

```
logic/contract-draft.ts   自社3種テンプレ／他社ひな形の懸念スキャン
runners/                  CLI から起動
```

- ドラフト: `SERVICE=商談分析 CLIENT=識学 AMOUNT=1500000 npm run contract-draft`
- 他社ひな形: `OTHER="支払は90日以内。" npm run contract-draft`
- ロジックテスト: `npm run test:houmu`
