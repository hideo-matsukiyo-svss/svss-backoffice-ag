/**
 * contract-classify.ts のテスト（実タイトル＋優先順の境界ケース）
 * 実行: npx tsx contract-classify.test.ts
 */
import assert from "node:assert";
import { classifyContract } from "./contract-classify.js";

let passed = 0;
function eq(label: string, title: string, expectedCode: string) {
  const r = classifyContract(title);
  if (r.code !== expectedCode) {
    console.error(`✗ ${label}: "${title}" → ${r.code}（期待 ${expectedCode}）`);
    throw new assert.AssertionError({ message: label });
  }
  console.log(`✓ ${label}: ${r.code}${r.matchedKeyword ? ` [${r.matchedKeyword}]` : ""}`);
  passed++;
}

/* 実メール由来のタイトル */
eq("覚書（iMARK）", "覚書_株式会社iMARK様_20260701", "06_覚書");
eq("業務委託（出岡）", "【SVSS】業務委託契約書_出岡英俊様", "04_業務委託契約書");
eq("NDA（.docx付）", "【SVSS】NDA_出岡英俊様.docx", "01_NDA");
eq("覚書（吉田）", "覚書_吉田麻衣様", "06_覚書");

/* 優先順の境界（語の重なり） */
eq("再委託 > 委託", "【SVSS】再委託合意書_山田様", "07_再委託合意書");
eq("委託×覚書 → 覚書が勝つ", "業務委託契約に関する覚書_原田真之様_20260901", "06_覚書");
eq("株式譲渡", "株式譲渡契約書_ABC社_20260401", "10_株式譲渡契約書");
eq("顧問", "顧問契約書_鈴木様", "11_顧問契約書");
eq("取引基本", "取引基本契約書_サイバーエージェント様", "02_取引基本契約書");
eq("基本契約(別名)", "基本契約書_XYZ", "02_取引基本契約書");
eq("MSA(英/全角)", "ＭＳＡ_Client", "02_取引基本契約書");
eq("注文書", "注文書_2026年9月_ABC", "03_注文書");
eq("発注書(別名)", "発注書_案件A", "03_注文書");
eq("個別契約 → 注文書", "業務委託個別契約書_P02", "03_注文書"); // 個別契約(6)が委託(8)より先

/* その他（未一致＝要確認） */
const other = classifyContract("コンサルティング合意_ACME_20260901");
if (!(other.code === "その他" && other.needsReview === true)) {
  console.error("✗ 未一致→その他＋要確認", other);
  throw new assert.AssertionError({ message: "その他" });
}
console.log("✓ 未一致→その他＋needsReview=true");
passed++;

console.log(`\n✅ 全 ${passed} ケース パス`);
