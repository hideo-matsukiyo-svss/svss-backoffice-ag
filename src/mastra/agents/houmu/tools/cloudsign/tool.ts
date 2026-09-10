/**
 * 法務AG / P3 — クラウドサイン締結完了メールの検知＆パース Mastra ツール
 * ------------------------------------------------------------
 * 役割: legal@svss.ltd 宛の「合意締結が完了しました」メールを取得し、
 *       構造化（契約種別/取引先の突合に渡せる形）して返す。
 * 依存: parser.ts（純粋関数・テスト済み）＋ Gmail クライアント（下記 GmailClient を実装して注入）。
 *
 * ※ 却下通知・別送信者は除外。冪等（二重処理防止）は下流の判断層(Notion Gold)で行うため、
 *   本ツールは docKey() を付けて返すだけに留める。
 */
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import {
  classifyCloudSignMail,
  parseCompletion,
  type RawMail,
  type CloudSignCompletion,
} from "./parser.js";

/**
 * Gmail 抽象。SVSS の Gmail 接続（サービスアカウント＋ドメイン委任 or 当該MBのOAuth）を
 * 実装してここへ注入する。search はスレッドでなく個々のメッセージが取れれば良い。
 */
export interface GmailClient {
  /** Gmail 検索クエリで該当メッセージのIDを返す */
  search(query: string): Promise<string[]>;
  /** メッセージIDから RawMail を取得（本文はプレーンテキスト、添付メタ付き） */
  getMessage(id: string): Promise<RawMail & { id: string }>;
}

/** 冪等キー: 同じ締結を二重処理しないための安定キー */
export function docKey(c: CloudSignCompletion): string {
  const day = c.signedAt.slice(0, 10);
  const domain = c.primaryCounterparty?.domain ?? "-";
  return `cloudsign:${day}:${c.docTitle}:${domain}`;
}

/** 検索クエリ（未処理の締結完了メールに絞る） */
export function buildQuery(opts: { newerThanDays?: number } = {}): string {
  const days = opts.newerThanDays ?? 3;
  // 却下は件名で除外。処理済み除外は判断層照合で行う（ここでは日数で絞る）。
  return [
    "from:support@cloudsign.jp",
    'subject:"合意締結が完了しました"',
    `newer_than:${days}d`,
  ].join(" ");
}

export interface DetectedContract {
  docKey: string;
  completion: CloudSignCompletion;
  /** 添付PDFが無く格納保留にすべきか（Slack Dで手動DL依頼） */
  needsManualPdf: boolean;
}

export const cloudsignDetectTool = createTool({
  id: "cloudsign-detect",
  description:
    "legal@svss.ltd 宛のクラウドサイン『合意締結が完了しました』メールを検知し、書類名・相手方(氏名/メール/ドメイン)・締結日・PDF添付有無に構造化して返す。却下通知・別送信者は除外する。",
  inputSchema: z.object({
    newerThanDays: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("何日前まで遡って検索するか（既定3日・毎時cron前提）"),
  }),
  outputSchema: z.object({
    contracts: z.array(z.any()).describe("DetectedContract[]"),
    skipped: z.object({ rejected: z.number(), other: z.number() }),
  }),
  execute: async (inputData, context) => {
    // Gmail は requestContext / mastra から注入する（未配線ならエラー）。
    const gmail =
      ((context.requestContext as any)?.get?.("gmail") as GmailClient | undefined) ??
      ((context.mastra as any)?.gmail as GmailClient | undefined);
    if (!gmail) throw new Error("GmailClient が注入されていません");

    const ids = await gmail.search(
      buildQuery({ newerThanDays: inputData.newerThanDays })
    );

    const contracts: DetectedContract[] = [];
    let rejected = 0;
    let other = 0;

    for (const id of ids) {
      const mail = await gmail.getMessage(id);
      const kind = classifyCloudSignMail(mail);
      if (kind === "rejected") { rejected++; continue; }
      if (kind === "other") { other++; continue; }

      const completion = parseCompletion(mail);
      contracts.push({
        docKey: docKey(completion),
        completion,
        needsManualPdf: !completion.hasPdf, // 添付なし → 保留（Slack D）
      });
    }

    return { contracts, skipped: { rejected, other } };
  },
});
