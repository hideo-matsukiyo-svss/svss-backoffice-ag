# 法務AG（houmu）

契約書ドラフト作成と、クラウドサイン締結後。

```
logic/contract-draft.ts   自社3種テンプレ／他社ひな形の懸念スキャン
logic/cloudsign-flow.ts   パース→種別→突合→格納プラン
tools/cloudsign/          既存の純粋モジュール
runners/                  tick / CLI から起動
data/                     モック受信箱・取引先マスタ
```

## 締結後（実接続）

判断は純ロジックのまま。Gmail / Drive は `shared/google`。既定は書き込みオフ。

Workspace 側の用意（コードでは代行できない）:

1. GCP で Gmail API・Drive API を有効化（Sheet を使うなら Sheets API も）
2. サービスアカウント JSON を `secrets/` などリポジトリ外へ
3. ドメイン全体の委任に `gmail.readonly` / `drive` /（任意）`spreadsheets.readonly`
4. `legal@svss.ltd` が原本層と `20_Client` の編集者であること

```bash
# 実メールを読んで計画だけ（Gold / Slack / Drive しない）
CLOUDSIGN_SOURCE=gmail CLOUDSIGN_DRIVE_WRITE=0 npm run cloudsign

# 計画が妥当なら本番格納
CLOUDSIGN_SOURCE=gmail CLOUDSIGN_DRIVE_WRITE=1 npm run cloudsign
```

`.env` の項目はルートの `.env.example` を参照。`npm start` の tick も同じ runner を使う。`DRIVE_WRITE=0` のままだと tick でも Drive しない。

- ドラフト: `SERVICE=商談分析 CLIENT=識学 AMOUNT=1500000 npm run contract-draft`
- 他社ひな形: `OTHER="支払は90日以内。" npm run contract-draft`
- ロジックテスト: `npm run test:houmu`
