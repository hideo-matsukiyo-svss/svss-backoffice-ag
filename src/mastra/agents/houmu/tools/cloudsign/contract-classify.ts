/**
 * 契約種別 判定（法務AG / P3）
 * ------------------------------------------------------------
 * 書類名（docTitle）を優先順キーワードで分類し、原本層の格納先フォルダを決める。
 * 依存なしの純粋関数（テスト可能）。ルールで確定＝LLM不要。
 *
 * 優先順の考え方: 「再委託」は「委託」を含む等、語が重なるため
 *   “具体的・複合な種別を上、汎用を下” に並べ、最初に当たった段で確定する。
 *   ※「業務委託契約に関する覚書」のような複合タイトルは “覚書”（書類の種類）を
 *     “業務委託”（主題）より優先＝覚書フォルダへ（松清方針・変更時はRULESの順序を入替）。
 */

/** 原本層ルート（契約種別フォルダの親） */
export const ORIGIN_ROOT_FOLDER_ID = "1VamfScE-9oav6GvKGkWJiVGAE2Z11x-x";

export interface ContractTypeRule {
  code: string;        // フォルダ名（種別コード）
  folderId: string;    // Drive フォルダID（原本層）
  keywords: string[];  // 書類名に含むと判定するキーワード（NFKC/大文字で照合）
}

/** 優先順（上から順にテスト・最初に当たった段で確定） */
export const RULES: ContractTypeRule[] = [
  { code: "07_再委託合意書",   folderId: "1Evwl81peIF_XfsHut2SUMjYPpeb00s1o", keywords: ["再委託"] },
  { code: "10_株式譲渡契約書", folderId: "1OxRRcllmurQZMhZ-c806FhZXojxRjD1Z", keywords: ["株式譲渡", "譲渡契約"] },
  { code: "11_顧問契約書",     folderId: "1kHgc6yjl_2PRduwQOuusfR_5u6vTQPnj", keywords: ["顧問", "アドバイザリー"] },
  { code: "01_NDA",           folderId: "1_pAUlqKBG1mezegFhEOQkZdVN9l8bwpo", keywords: ["NDA", "秘密保持", "機密保持", "NON-DISCLOSURE"] },
  { code: "02_取引基本契約書", folderId: "1YmOXQOV42lCnK6z5LD0iBpO8qmE8mf7-", keywords: ["取引基本", "基本契約", "MSA", "MASTER"] },
  { code: "03_注文書",         folderId: "1u_jSTCh4m0sWKUvlhC1cAOergGNeJCW9", keywords: ["注文書", "発注書", "個別契約"] },
  { code: "06_覚書",           folderId: "1QjDICElGr1BF3BDj1L3SZRIEYKT08rj3", keywords: ["覚書", "覚え書き", "メモランダム", "MOU"] },
  { code: "04_業務委託契約書", folderId: "1bUSUbSnXVl2YwOG1mSJVJKxNrdSHW0u6", keywords: ["業務委託", "準委任", "請負", "委託"] },
];

/** どのルールにも当たらないときの格納先 */
export const OTHER_FOLDER = { code: "その他", folderId: "1B-vxNk79eEuGqAvwEbvQYnTVEoiKz296" };

export interface ClassifyResult {
  matched: boolean;         // ルールに一致したか
  code: string;             // 種別コード（フォルダ名）／未一致は "その他"
  folderId: string;         // 原本層の格納先フォルダID
  contractType: string;     // Notion台帳「契約種別」に入れる表示名
  matchedKeyword?: string;  // 当たったキーワード（監査用）
  needsReview: boolean;     // 未一致 → Slack A で種別確認
}

/** 照合用に正規化（全角半角統一＋英字大文字化） */
function norm(s: string): string {
  return (s ?? "").normalize("NFKC").toUpperCase();
}

/** コードから表示名（"04_業務委託契約書" → "業務委託契約書"） */
function displayName(code: string): string {
  return code.replace(/^\d+_/, "");
}

/**
 * 書類名から契約種別を判定する。
 * @param docTitle 完了メールの「タイトル」（＝書類名）
 */
export function classifyContract(docTitle: string): ClassifyResult {
  const title = norm(docTitle);
  for (const rule of RULES) {
    for (const kw of rule.keywords) {
      if (title.includes(norm(kw))) {
        return {
          matched: true,
          code: rule.code,
          folderId: rule.folderId,
          contractType: displayName(rule.code),
          matchedKeyword: kw,
          needsReview: false,
        };
      }
    }
  }
  return {
    matched: false,
    code: OTHER_FOLDER.code,
    folderId: OTHER_FOLDER.folderId,
    contractType: "その他",
    needsReview: true, // Slack A：人に種別を確認
  };
}
