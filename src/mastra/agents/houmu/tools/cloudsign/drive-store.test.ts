/**
 * drive-store.ts のテスト（純粋ロジック＋モックDriveでE2E）
 * 実行: npx tsx drive-store.test.ts
 */
import assert from "node:assert";
import {
  buildFileName, dedupeFileName, isClientFolderOf, planStorage,
  findOrCreateContractFolder, storeContract, BUSINESS_ROOT_FOLDER_ID,
  type DriveClient, type DriveChild,
} from "./drive-store.js";
import type { ClassifyResult } from "./contract-classify.js";
import type { MatchResult } from "./partner-match.js";

let passed = 0;
function check(label: string, cond: boolean, extra?: unknown) {
  if (!cond) { console.error(`✗ ${label}`, extra ?? ""); throw new assert.AssertionError({ message: label }); }
  console.log(`✓ ${label}`); passed++;
}

void (async () => {
/* ---- buildFileName ---- */
check("末尾空白+.pdf を整形", buildFileName("覚書_iMARK様_20260701 .pdf") === "覚書_iMARK様_20260701.pdf", buildFileName("覚書_iMARK様_20260701 .pdf"));
check("拡張子なし→.pdf付与", buildFileName("業務委託契約書_出岡英俊様") === "業務委託契約書_出岡英俊様.pdf");
check("前後トリム", buildFileName("  覚書_吉田麻衣様  ") === "覚書_吉田麻衣様.pdf");

/* ---- dedupeFileName ---- */
check("衝突なし", dedupeFileName(["a.pdf"], "b.pdf") === "b.pdf");
check("衝突→_2", dedupeFileName(["b.pdf"], "b.pdf") === "b_2.pdf");
check("連続衝突→_3", dedupeFileName(["b.pdf", "b_2.pdf"], "b.pdf") === "b_3.pdf");

/* ---- isClientFolderOf（境界） ---- */
check("P10 一致", isClientFolderOf("P10", "P10_トラスティパートナーズ") === true);
check("P1 は P10_ に不一致", isClientFolderOf("P1", "P10_トラスティパートナーズ") === false);
check("P10 は P100_ に不一致", isClientFolderOf("P10", "P100_Foo") === false);

/* ---- planStorage ---- */
const clsNDA: ClassifyResult = { matched: true, code: "01_NDA", folderId: "originNDA", contractType: "NDA", needsReview: false };
const clsOther: ClassifyResult = { matched: false, code: "その他", folderId: "originOther", contractType: "その他", needsReview: true };
const mAuto: MatchResult = { status: "auto", reason: "domain", pNo: "P10", clientName: "トラスティパートナーズ", needsReview: false };
const mNA: MatchResult = { status: "not_applicable", reason: "generic_or_personal", needsReview: false };
const mReview: MatchResult = { status: "needs_review", reason: "new_or_unknown", needsReview: true, slackCase: "B" };

{
  const p = planStorage(false, clsNDA, mAuto);
  check("PDFなし→hold", p.hold === true && p.origin.store === false, p);
}
{
  const p = planStorage(true, clsNDA, mAuto);
  check("auto→原本＋事業サイド両方", p.origin.store === true && p.business.store === true && p.business.pNo === "P10", p);
}
{
  const p = planStorage(true, clsNDA, mNA);
  check("非クライアント→原本のみ", p.origin.store === true && p.business.store === false && p.business.skipReason === "not_client", p);
}
{
  const p = planStorage(true, clsNDA, mReview);
  check("要確認→原本のみ(事業サイドは保留)", p.business.store === false && p.business.skipReason === "await_review", p);
}
{
  const p = planStorage(true, clsOther, mNA);
  check("種別その他→原本は暫定格納", p.origin.store === true && p.origin.provisional === true, p);
}

/* ---- モックDrive ---- */
function mockDrive() {
  const tree: Record<string, DriveChild[]> = {
    [BUSINESS_ROOT_FOLDER_ID]: [
      { id: "p10", name: "P10_トラスティパートナーズ", isFolder: true },
      { id: "p25", name: "P25_アンカートレーディング", isFolder: true },
    ],
    p10: [
      { id: "p10c", name: "20_Contract", isFolder: true },
      { id: "p10s", name: "02_Sales", isFolder: true },
    ],
    p25: [{ id: "p25s", name: "02_Sales", isFolder: true }], // 20_Contract なし
    originNDA: [],
    originOther: [],
    p10c: [],
  };
  const uploads: { name: string; parentId: string }[] = [];
  const created: { name: string; parentId: string }[] = [];
  let seq = 1;
  const drive: DriveClient = {
    async listChildren(id) { return tree[id] ?? []; },
    async createFolder(name, parentId) {
      const id = `new${seq++}`;
      (tree[parentId] ??= []).push({ id, name, isFolder: true });
      tree[id] = [];
      created.push({ name, parentId });
      return { id, name };
    },
    async uploadPdf(name, parentId) {
      (tree[parentId] ??= []).push({ id: `f${seq++}`, name, isFolder: false });
      uploads.push({ name, parentId });
      return { id: `f${seq}`, webViewLink: `https://drive/${parentId}/${name}` };
    },
  };
  return { drive, uploads, created, tree };
}

/* ---- findOrCreateContractFolder ---- */
{
  const { drive } = mockDrive();
  const id = await findOrCreateContractFolder(drive, "P10", BUSINESS_ROOT_FOLDER_ID);
  check("P10の20_Contractを解決", id === "p10c", id);
}
{
  const { drive, created } = mockDrive();
  const id = await findOrCreateContractFolder(drive, "P25", BUSINESS_ROOT_FOLDER_ID);
  check("P25は20_Contractを作成", created.some((c) => c.name === "20_Contract" && c.parentId === "p25") && id.startsWith("new"), created);
}

/* ---- storeContract E2E ---- */
{
  const { drive, uploads } = mockDrive();
  const r = await storeContract(drive, {
    docTitle: "覚書_株式会社iMARK様_20260701 ", hasPdf: true, pdfContent: "PDF",
    classify: clsNDA, match: mAuto,
  });
  check("E2E auto: 原本層に格納", r.originDrive?.folderId === "originNDA");
  check("E2E auto: 事業サイド(P10)に格納", r.businessDrive?.pNo === "P10");
  check("E2E auto: アップロード2件", uploads.length === 2, uploads);
  check("E2E auto: ファイル名整形", uploads[0].name === "覚書_株式会社iMARK様_20260701.pdf", uploads[0].name);
}
{
  const { drive, uploads } = mockDrive();
  const r = await storeContract(drive, {
    docTitle: "業務委託契約書_出岡英俊様", hasPdf: true, pdfContent: "PDF",
    classify: { matched: true, code: "04_業務委託契約書", folderId: "originNDA", contractType: "業務委託契約書", needsReview: false },
    match: mNA,
  });
  check("E2E 非クライアント: 原本のみ(1件)", uploads.length === 1 && !r.businessDrive && r.businessSkipped === "not_client", r);
}
{
  const { drive, uploads } = mockDrive();
  const r = await storeContract(drive, {
    docTitle: "覚書(Techtical様_202604)", hasPdf: false, pdfContent: "",
    classify: clsNDA, match: mReview,
  });
  check("E2E 添付なし: 何も格納せずhold", r.hold === true && uploads.length === 0, r);
}

console.log(`\n✅ 全 ${passed} ケース パス`);
})().catch((e) => { console.error(e); process.exit(1); });
