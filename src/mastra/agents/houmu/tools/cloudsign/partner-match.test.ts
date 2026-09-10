/**
 * partner-match.ts のテスト
 * 実行: npx tsx partner-match.test.ts
 * ドメインは実データ由来を一部使用（trusty-partners.co.jp=P10, sessioninc.jp=フリーランス, imark-tyo.co.jp=未登録法人）。
 */
import assert from "node:assert";
import {
  matchPartner,
  rowToRecord,
  normalizeCompany,
  type PartnerRecord,
  type Counterparty,
} from "./partner-match.js";

let passed = 0;
function check(label: string, cond: boolean, extra?: unknown) {
  if (!cond) {
    console.error(`✗ ${label}`, extra ?? "");
    throw new assert.AssertionError({ message: label });
  }
  console.log(`✓ ${label}`);
  passed++;
}

/* 取引先マスタ（Sheet 行 → レコード変換もここで検証） */
const master: PartnerRecord[] = [
  rowToRecord({ pNo: "P10", name: "トラスティパートナーズ", aliases: "トラスティーパートナーズ, Trusty Partners", domains: "trusty-partners.co.jp", target: "○" }),
  rowToRecord({ pNo: "P08", name: "Keyware solutions（人事部）", aliases: "キーウェアソリューションズ", domains: "keyware.co.jp", deptCondition: "書類名に「人事」", target: "○" }),
  rowToRecord({ pNo: "P09", name: "Keyware solutions（IT基盤構築本部）", aliases: "キーウェアソリューションズ", domains: "keyware.co.jp", deptCondition: "書類名に「IT基盤」「基盤構築」", target: "○" }),
  rowToRecord({ pNo: "P22", name: "nulab", aliases: "ヌーラボ, Nulab", domains: "nulab.com", target: "○" }),
  rowToRecord({ pNo: "P24", name: "SVSS", aliases: "", domains: "svss.ltd", target: "—" }),
  rowToRecord({ pNo: "—", name: "出岡英俊(業務委託)", aliases: "", domains: "sessioninc.jp", target: "—" }),
];

/* rowToRecord の変換 */
check("行変換: ドメイン小文字配列", master[0].domains[0] === "trusty-partners.co.jp");
check("行変換: 別名分割", master[0].aliases.length === 2, master[0].aliases);
check("行変換: 部署キーワード抽出", JSON.stringify(master[2].deptKeywords) === JSON.stringify(["IT基盤", "基盤構築"]), master[2].deptKeywords);
check("行変換: 対象○=true / —=false", master[0].target === true && master[4].target === false);

/* 正規化 */
check("正規化: 長音・法人格の吸収", normalizeCompany("トラスティーパートナーズ株式会社") === normalizeCompany("トラスティパートナーズ"), normalizeCompany("トラスティーパートナーズ株式会社"));

const cp = (o: Partial<Counterparty>): Counterparty => o;

/* 段1: ドメイン一致 → auto */
{
  const r = matchPartner(cp({ domain: "trusty-partners.co.jp" }), "業務委託契約書_トラスティ様", master);
  check("ドメイン一致→auto P10", r.status === "auto" && r.pNo === "P10" && r.reason === "domain", r);
}

/* 段1: Keyware 部署で確定 */
{
  const r = matchPartner(cp({ domain: "keyware.co.jp" }), "【SVSS】業務委託契約書_人事部_田中様", master);
  check("Keyware 人事→P08", r.status === "auto" && r.pNo === "P08" && r.reason === "domain_dept", r);
}
{
  const r = matchPartner(cp({ domain: "keyware.co.jp" }), "基本契約書_IT基盤構築本部", master);
  check("Keyware IT基盤→P09", r.status === "auto" && r.pNo === "P09", r);
}
{
  const r = matchPartner(cp({ domain: "keyware.co.jp" }), "覚書_キーウェア様", master);
  check("Keyware 部署不明→要確認C(候補2)", r.status === "needs_review" && r.slackCase === "C" && r.candidates?.length === 2, r);
}

/* 段3: 社名/別名一致（ドメイン無し） */
{
  const r = matchPartner(cp({ company: "ヌーラボ" }), "覚書_ヌーラボ", master);
  check("社名(別名)一致→auto P22", r.status === "auto" && r.pNo === "P22" && r.reason === "company", r);
}

/* 対象外（辞書登録済みの非クライアント） */
{
  const r = matchPartner(cp({ domain: "sessioninc.jp" }), "【SVSS】業務委託契約書_出岡英俊様", master);
  check("フリーランス(登録済—)→対象外", r.status === "not_applicable" && r.reason === "known_non_client", r);
}

/* 汎用/個人ドメイン → 対象外 */
{
  const r = matchPartner(cp({ domain: "gmail.com", isGeneric: true, name: "山田太郎" }), "業務委託契約書_山田太郎様", master);
  check("gmail(個人)→対象外", r.status === "not_applicable" && r.reason === "generic_or_personal", r);
}

/* 企業ドメイン未登録 → 要確認B（新規） */
{
  const r = matchPartner(cp({ domain: "imark-tyo.co.jp" }), "覚書_株式会社iMARK様_20260701", master);
  check("未登録の企業ドメイン→要確認B", r.status === "needs_review" && r.slackCase === "B" && r.reason === "new_or_unknown", r);
}

/* 手掛かりなし → 対象外 */
{
  const r = matchPartner(undefined, "何かの契約書", master);
  check("相手方不明→対象外", r.status === "not_applicable", r);
}

console.log(`\n✅ 全 ${passed} ケース パス`);
