/**
 * 取引先 突合（法務AG / P3）
 * ------------------------------------------------------------
 * 完了メールの相手方（ドメイン/社名）を取引先マスタ（Google Sheet）と突合し、
 * 事業サイドの格納先 P## を決める。依存なしの純粋関数（テスト可能）。
 *
 * 主キー = 受信者メールのドメイン、補助キー = 正規化した社名。
 * 上から順にテストし、最初に確定した段で返す（設計: P3_取引先突合ロジック.md）。
 */

/** 汎用（個人）ドメイン。会社シグナルにしない */
export const GENERIC_DOMAINS = [
  "gmail.com", "icloud.com", "outlook.com", "hotmail.com",
  "yahoo.co.jp", "yahoo.com", "docomo.ne.jp", "ezweb.ne.jp", "au.com", "me.com",
];

/** 取引先マスタの1行（Google Sheet 由来） */
export interface PartnerRecord {
  pNo: string;              // "P10"
  name: string;             // 正式名称
  aliases: string[];        // 別名・表記ゆれ
  domains: string[];        // メールドメイン（小文字）
  deptKeywords: string[];   // 部署条件（複数P##の絞り込み用）例: ["人事"]
  target: boolean;          // 事業サイド対象（○=true / —=false）
  memo?: string;
}

/** 突合に渡す相手方情報（parser の primaryCounterparty から） */
export interface Counterparty {
  domain?: string;
  isGeneric?: boolean;
  company?: string;   // 受信者ブロックの（会社名）があれば
  name?: string;      // 受信者氏名
}

export type MatchStatus = "auto" | "needs_review" | "not_applicable";
export type MatchReason =
  | "domain"            // ドメイン一致（確定）
  | "domain_dept"       // ドメイン＋部署で確定
  | "company"           // 社名/別名で確定
  | "known_non_client"  // 対象外として辞書登録済み（自社/フリーランス等）
  | "generic_or_personal" // 汎用/個人ドメイン・手掛かりなし
  | "ambiguous_dept"    // 同一ドメインで部署が絞れない（Slack C）
  | "new_or_unknown";   // 企業ドメインだが未登録（Slack B）

export interface MatchResult {
  status: MatchStatus;
  reason: MatchReason;
  pNo?: string;
  clientName?: string;
  needsReview: boolean;
  slackCase?: "B" | "C";        // 要確認の種類
  candidates?: PartnerRecord[]; // Slack C の候補（部署違い）
}

const CORP =
  /(株式会社|有限会社|合同会社|一般社団法人|一般財団法人|（株）|\(株\)|㈱|（有）|\(有\)|㈲|Inc\.?|Co\.?,?\s*Ltd\.?|Ltd\.?|LLC|K\.K\.)/gi;

/** 社名の正規化（法人格・敬称・末尾番号除去、全半角/大小文字/長音を吸収） */
export function normalizeCompany(s?: string): string {
  if (!s) return "";
  let t = s.normalize("NFKC");
  t = t.replace(CORP, "");
  t = t.replace(/(様|御中|さま|さん|殿)/g, "");
  t = t.replace(/[_\s]*\d{4,}.*$/, ""); // 末尾の日付/番号ブロック
  t = t.toUpperCase();
  t = t.replace(/[\s・･ー\-_,.、。／/（）()「」\[\]]/g, "");
  return t;
}

/** 部署条件テキストからキーワードを抽出（Sheet の「書類名に「人事」」→ ["人事"]） */
export function parseDeptKeywords(cell?: string): string[] {
  if (!cell) return [];
  const inBrackets = [...cell.matchAll(/[「『]([^」』]+)[」』]/g)].map((m) => m[1].trim());
  if (inBrackets.length) return inBrackets;
  return cell.split(/[\/／,、]/).map((s) => s.trim()).filter(Boolean);
}

function normDomain(d?: string): string {
  return (d ?? "").trim().toLowerCase();
}

/**
 * 相手方を取引先マスタと突合する。
 * @param cp    相手方（parser の primaryCounterparty）
 * @param docTitle 書類名（部署絞り込み用）
 * @param master 取引先マスタ
 */
export function matchPartner(
  cp: Counterparty | undefined,
  docTitle: string,
  master: PartnerRecord[]
): MatchResult {
  const domain = normDomain(cp?.domain);
  const isGeneric =
    cp?.isGeneric ?? (domain ? GENERIC_DOMAINS.includes(domain) : false);
  const companyHints = [cp?.company, cp?.name].filter(Boolean) as string[];

  // 手掛かりなし（相手方不明・個人名のみでドメインも無い）
  if (!domain && companyHints.length === 0) {
    return { status: "not_applicable", reason: "generic_or_personal", needsReview: false };
  }

  // --- 段1: ドメイン一致 ---
  if (domain && !isGeneric) {
    const hit = master.filter((r) => r.domains.map(normDomain).includes(domain));
    if (hit.length) {
      const targets = hit.filter((r) => r.target);
      if (targets.length === 0) {
        // 対象外として登録済み（自社・フリーランス等）
        return { status: "not_applicable", reason: "known_non_client", needsReview: false };
      }
      if (targets.length === 1) {
        return { status: "auto", reason: "domain", pNo: targets[0].pNo, clientName: targets[0].name, needsReview: false };
      }
      // 複数P##（同一社・部署違い）→ 部署キーワードで絞る
      const title = docTitle.normalize("NFKC").toUpperCase();
      const byDept = targets.filter((r) =>
        r.deptKeywords.some((k) => title.includes(k.normalize("NFKC").toUpperCase()))
      );
      if (byDept.length === 1) {
        return { status: "auto", reason: "domain_dept", pNo: byDept[0].pNo, clientName: byDept[0].name, needsReview: false };
      }
      return {
        status: "needs_review",
        reason: "ambiguous_dept",
        needsReview: true,
        slackCase: "C",
        candidates: targets,
      };
    }
  }

  // --- 段3: 社名/別名一致（ドメインで決まらないとき） ---
  if (companyHints.length) {
    const normHints = companyHints.map(normalizeCompany).filter((h) => h.length >= 2);
    const matched = master.filter((r) => {
      if (!r.target) return false;
      const keys = [r.name, ...r.aliases].map(normalizeCompany).filter((k) => k.length >= 2);
      return keys.some((k) => normHints.some((h) => h === k || h.includes(k) || k.includes(h)));
    });
    if (matched.length === 1) {
      return { status: "auto", reason: "company", pNo: matched[0].pNo, clientName: matched[0].name, needsReview: false };
    }
    if (matched.length > 1) {
      return { status: "needs_review", reason: "ambiguous_dept", needsReview: true, slackCase: "C", candidates: matched };
    }
  }

  // --- 段4/5: 汎用/個人 or 企業ドメイン未登録 ---
  if (isGeneric) {
    // 個人（汎用ドメイン）で社名も当たらない → 事業サイド対象外
    return { status: "not_applicable", reason: "generic_or_personal", needsReview: false };
  }
  // 企業ドメインだが未登録 → 新規クライアント？（Slack B）
  return { status: "needs_review", reason: "new_or_unknown", needsReview: true, slackCase: "B" };
}

/** Sheet の生行 → PartnerRecord（ツール側ローダーが使う純粋変換） */
export interface RawPartnerRow {
  pNo: string;
  name: string;
  aliases?: string;        // "A, B" カンマ区切り
  domains?: string;        // "x.co.jp, y.jp"
  deptCondition?: string;  // "書類名に「人事」"
  target?: string;         // "○" / "—"
}
export function rowToRecord(row: RawPartnerRow): PartnerRecord {
  const split = (s?: string) =>
    (s ?? "").split(/[,、\/／]/).map((x) => x.trim()).filter(Boolean);
  return {
    pNo: row.pNo.trim(),
    name: row.name.trim(),
    aliases: split(row.aliases),
    domains: split(row.domains).map((d) => d.toLowerCase()),
    deptKeywords: parseDeptKeywords(row.deptCondition),
    target: (row.target ?? "").trim() === "○",
    memo: undefined,
  };
}
