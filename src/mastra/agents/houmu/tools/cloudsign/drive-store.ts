/**
 * 二重格納（法務AG / P3）
 * ------------------------------------------------------------
 * 締結PDFを Drive に格納する:
 *   ① 原本層（契約種別フォルダ）… 常に格納（種別が「その他/要確認」でも暫定格納）
 *   ② 事業サイド（20_Client / P##_取引先 / 20_Contract）… クライアント確定時のみ
 * 純粋ロジック（格納プラン・命名衝突回避・P##フォルダ解決）＋ DriveClient 注入の実処理。
 */
import type { ClassifyResult } from "./contract-classify.js";
import type { MatchResult } from "./partner-match.js";

/** 事業サイドのルート（20_Client） */
export const BUSINESS_ROOT_FOLDER_ID = "1xF9Nx_8v4vFb5eULOJxUTDDpHGiCKF4-";
/** 各取引先フォルダ内の契約サブフォルダ名 */
export const CONTRACT_SUBFOLDER = "20_Contract";

/* ============ 純粋ロジック（テスト可能） ============ */

/** 書類名 → 保存ファイル名（前後空白トリム・.pdf を保証） */
export function buildFileName(docTitle: string): string {
  let name = (docTitle ?? "").trim().replace(/\s+\.pdf$/i, ".pdf");
  if (!/\.pdf$/i.test(name)) name += ".pdf";
  return name;
}

/** 同名衝突を避ける（既存にあれば `_2`, `_3` … を挿入） */
export function dedupeFileName(existing: string[], desired: string): string {
  const set = new Set(existing);
  if (!set.has(desired)) return desired;
  const m = desired.match(/^(.*?)(\.[^.]+)?$/);
  const base = m?.[1] ?? desired;
  const ext = m?.[2] ?? "";
  for (let i = 2; i < 1000; i++) {
    const cand = `${base}_${i}${ext}`;
    if (!set.has(cand)) return cand;
  }
  return `${base}_${Date.now()}${ext}`;
}

/** 取引先フォルダ名が P## のものか（"P10" が "P100" 等に誤マッチしないよう境界を見る） */
export function isClientFolderOf(pNo: string, folderName: string): boolean {
  return new RegExp(`^${pNo}[_\\s（(]`).test(folderName) || folderName === pNo;
}

export interface StoragePlan {
  hold: boolean;                  // PDF未添付 → 格納保留（Slack D）
  origin: { store: boolean; folderId?: string; provisional: boolean }; // 種別が要確認なら暫定
  business: { store: boolean; pNo?: string; skipReason?: string };
}

/**
 * 何をどこへ格納するかを決める（副作用なし）。
 * @param hasPdf 締結PDFが添付されているか
 */
export function planStorage(
  hasPdf: boolean,
  classify: ClassifyResult,
  match: MatchResult
): StoragePlan {
  if (!hasPdf) {
    return {
      hold: true,
      origin: { store: false, provisional: false },
      business: { store: false, skipReason: "no_pdf" },
    };
  }
  const origin = {
    store: true,
    folderId: classify.folderId,
    provisional: classify.needsReview, // その他＝暫定（Slack Aで確定後に移動）
  };
  let business: StoragePlan["business"];
  if (match.status === "auto" && match.pNo) {
    business = { store: true, pNo: match.pNo };
  } else {
    business = {
      store: false,
      skipReason: match.status === "needs_review" ? "await_review" : "not_client",
    };
  }
  return { hold: false, origin, business };
}

/* ============ DriveClient（実処理・注入） ============ */

export interface DriveChild { id: string; name: string; isFolder: boolean; }
export interface DriveClient {
  listChildren(folderId: string): Promise<DriveChild[]>;
  createFolder(name: string, parentId: string): Promise<{ id: string; name: string }>;
  uploadPdf(
    name: string,
    parentId: string,
    content: Buffer | Uint8Array | string
  ): Promise<{ id: string; webViewLink: string }>;
}

/** P##_取引先フォルダ → 配下の 20_Contract（無ければ作成）の folderId を返す */
export async function findOrCreateContractFolder(
  drive: DriveClient,
  pNo: string,
  clientRootId: string = BUSINESS_ROOT_FOLDER_ID
): Promise<string> {
  const roots = await drive.listChildren(clientRootId);
  const client = roots.find((c) => c.isFolder && isClientFolderOf(pNo, c.name));
  if (!client) {
    throw new Error(`取引先フォルダが見つかりません: ${pNo}（20_Client 直下）`);
  }
  const subs = await drive.listChildren(client.id);
  const contract = subs.find((c) => c.isFolder && c.name === CONTRACT_SUBFOLDER);
  if (contract) return contract.id;
  const created = await drive.createFolder(CONTRACT_SUBFOLDER, client.id);
  return created.id;
}

export interface StoreResult {
  hold: boolean;
  originDrive?: { url: string; fileId: string; folderId: string };
  businessDrive?: { url: string; fileId: string; pNo: string };
  businessSkipped?: string;
}

/**
 * 二重格納を実行する。冪等（同一書類の重複処理防止）は上流の判断層で担保する前提。
 * @param pdfContent 締結PDFのバイト列（Gmail添付から取得）
 */
export async function storeContract(
  drive: DriveClient,
  args: {
    docTitle: string;
    hasPdf: boolean;
    pdfContent: Buffer | Uint8Array | string;
    classify: ClassifyResult;
    match: MatchResult;
  }
): Promise<StoreResult> {
  const plan = planStorage(args.hasPdf, args.classify, args.match);
  if (plan.hold) return { hold: true };

  const baseName = buildFileName(args.docTitle);
  const result: StoreResult = { hold: false };

  // ① 原本層
  if (plan.origin.store && plan.origin.folderId) {
    const existing = (await drive.listChildren(plan.origin.folderId)).map((c) => c.name);
    const name = dedupeFileName(existing, baseName);
    const up = await drive.uploadPdf(name, plan.origin.folderId, args.pdfContent);
    result.originDrive = { url: up.webViewLink, fileId: up.id, folderId: plan.origin.folderId };
  }

  // ② 事業サイド
  if (plan.business.store && plan.business.pNo) {
    const contractFolderId = await findOrCreateContractFolder(drive, plan.business.pNo);
    const existing = (await drive.listChildren(contractFolderId)).map((c) => c.name);
    const name = dedupeFileName(existing, baseName);
    const up = await drive.uploadPdf(name, contractFolderId, args.pdfContent);
    result.businessDrive = { url: up.webViewLink, fileId: up.id, pNo: plan.business.pNo };
  } else {
    result.businessSkipped = plan.business.skipReason;
  }

  return result;
}
