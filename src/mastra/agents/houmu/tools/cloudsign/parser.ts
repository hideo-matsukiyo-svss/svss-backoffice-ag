/**
 * CloudSign 締結完了メール パーサー（法務AG / P3）
 * ------------------------------------------------------------
 * クラウドサインはライトプラン（API連携なし）のため、締結の合図は
 * support@cloudsign.jp から届く「合意締結が完了しました」メールで受ける。
 * 本モジュールは Gmail などに依存しない純粋関数のみ（＝単体テスト可能）。
 * Mastra ツール側（tool.ts）が Gmail から RawMail を用意してここへ渡す。
 */

/** クラウドサインの送信元アドレス（固定） */
export const CLOUDSIGN_SENDER = "support@cloudsign.jp";
/** 自社ドメイン（相手方＝取引先の突合から除外する） */
export const SELF_DOMAINS = ["svss.ltd"];
/** 個人扱いする汎用メールドメイン（会社シグナルにしない） */
export const GENERIC_DOMAINS = [
  "gmail.com", "icloud.com", "outlook.com", "hotmail.com",
  "yahoo.co.jp", "yahoo.com", "docomo.ne.jp", "ezweb.ne.jp", "au.com", "me.com",
];

export type CloudSignMailKind = "completion" | "rejected" | "other";

/** Gmail から渡ってくる 1 通分の最小情報 */
export interface RawMail {
  sender: string;        // 例: "support@cloudsign.jp" / "CloudSign <support@cloudsign.jp>"
  subject: string;
  plaintextBody: string;
  date: string;          // ISO-8601（＝締結日として使う）
  attachments?: { filename: string; mimeType: string }[];
}

export interface Party {
  name: string;
  email: string;
  company?: string;      // 氏名の後の（会社名）があれば
  domain?: string;       // email のドメイン（小文字）
  isGeneric?: boolean;   // 汎用（個人）ドメインか
}

export interface CloudSignCompletion {
  kind: "completion";
  docTitle: string;                 // タイトル（＝書類名）
  sender: Party;                    // 書類の送信者（＝自社 SVSS法務担当）
  receivers: Party[];              // 書類の受信者（相手方）
  counterparties: Party[];         // receivers から自社ドメインを除いたもの
  primaryCounterparty?: Party;     // 突合の主対象（先頭の企業ドメイン相手）
  hasPdf: boolean;                 // 締結PDFが添付されているか
  attachmentMissingNotice: boolean;// 本文に「添付されていません」があるか
  signedAt: string;                // 締結日（メール日時）
  raw: RawMail;
}

const EMAIL_RE = /[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/;

const LABEL_TITLE = /^タイトル\s*[:：]/;
const LABEL_SENDER = /^書類の送信者\s*[:：]/;
const LABEL_RECEIVER = /^書類の受信者\s*\d*\s*[:：]/;

function isLabel(line: string): boolean {
  return LABEL_TITLE.test(line) || LABEL_SENDER.test(line) || LABEL_RECEIVER.test(line);
}

/** "Name <addr@x>" / "addr@x" からアドレスを取り出して小文字化 */
export function extractEmailAddress(from: string): string {
  const m = from.match(EMAIL_RE);
  return m ? m[0].toLowerCase() : "";
}

function domainOf(email: string): string {
  const at = email.lastIndexOf("@");
  return at >= 0 ? email.slice(at + 1).toLowerCase() : "";
}

/** メールの種別を判定（完了 / 却下 / その他） */
export function classifyCloudSignMail(mail: RawMail): CloudSignMailKind {
  if (extractEmailAddress(mail.sender) !== CLOUDSIGN_SENDER) return "other";
  const subject = mail.subject ?? "";
  if (/却下されました/.test(subject)) return "rejected";
  if (/合意締結が完了しました/.test(subject)) return "completion";
  // 件名が取れないケースの保険（本文で判定）
  if (/却下/.test(mail.plaintextBody)) return "rejected";
  if (/合意締結が完了/.test(mail.plaintextBody)) return "completion";
  return "other";
}

/** 本文を行配列へ（トリム済み・末尾の注意書き/フッターは除外） */
function bodyLines(body: string): string[] {
  const all = body.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim());
  // 「※」注意書き・区切り「---」・末尾「クラウドサイン …」以降は本文外
  let end = all.length;
  for (let i = 0; i < all.length; i++) {
    if (/^※/.test(all[i]) || all[i] === "---" || /^クラウドサイン\b/.test(all[i])) {
      end = i;
      break;
    }
  }
  return all.slice(0, end);
}

/** ラベル行の直後から、空行または次ラベルまでの内容行を集める */
function collectBlock(lines: string[], startIdx: number): string[] {
  const out: string[] = [];
  for (let i = startIdx; i < lines.length; i++) {
    const l = lines[i];
    if (l === "") {
      if (out.length) break;
      continue;
    }
    if (isLabel(l)) break;
    out.push(l);
  }
  return out;
}

/** 氏名から「様/さま」と末尾（会社名）を除去し、会社名を分離 */
function parseNameLine(line: string): { name: string; company?: string } {
  let s = line.trim();
  let company: string | undefined;
  const paren = s.match(/[（(]([^）)]+)[）)]\s*$/);
  if (paren) {
    company = paren[1].trim();
    s = s.slice(0, paren.index).trim();
  }
  s = s.replace(/(様|さま|さん|殿)\s*$/u, "").trim();
  return { name: s, company };
}

function parsePartyBlock(block: string[]): Party {
  const emailLine = block.find((l) => EMAIL_RE.test(l)) ?? "";
  const email = (emailLine.match(EMAIL_RE)?.[0] ?? "").toLowerCase();
  const nameLine = block.find((l) => l && !EMAIL_RE.test(l)) ?? "";
  const { name, company } = parseNameLine(nameLine);
  const domain = domainOf(email);
  return {
    name,
    email,
    company,
    domain: domain || undefined,
    isGeneric: domain ? GENERIC_DOMAINS.includes(domain) : undefined,
  };
}

function titleFromSubject(subject: string): string {
  const m = subject.match(/「(.+?)」の合意締結が完了しました/);
  return m ? m[1].trim() : "";
}

/**
 * 締結完了メールを構造化する。
 * classifyCloudSignMail(mail) === "completion" のメールにのみ使うこと。
 */
export function parseCompletion(mail: RawMail): CloudSignCompletion {
  const lines = bodyLines(mail.plaintextBody);

  let docTitle = "";
  let sender: Party = { name: "", email: "" };
  const receivers: Party[] = [];

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (LABEL_TITLE.test(l)) {
      // ラベル行に値が続く場合（"タイトル：xxx"）と次行の両対応
      const inline = l.replace(LABEL_TITLE, "").trim();
      docTitle = (inline || collectBlock(lines, i + 1)[0] || "").trim();
    } else if (LABEL_SENDER.test(l)) {
      sender = parsePartyBlock(collectBlock(lines, i + 1));
    } else if (LABEL_RECEIVER.test(l)) {
      receivers.push(parsePartyBlock(collectBlock(lines, i + 1)));
    }
  }

  if (!docTitle) docTitle = titleFromSubject(mail.subject);

  const counterparties = receivers.filter(
    (r) => r.domain && !SELF_DOMAINS.includes(r.domain)
  );
  // 突合の主対象＝企業ドメインの相手を優先、無ければ先頭
  const primaryCounterparty =
    counterparties.find((c) => !c.isGeneric) ?? counterparties[0];

  const attachmentMissingNotice = /添付されていません/.test(mail.plaintextBody);
  const hasPdf =
    !attachmentMissingNotice &&
    !!mail.attachments?.some(
      (a) => a.mimeType === "application/pdf" || /\.pdf$/i.test(a.filename)
    );

  return {
    kind: "completion",
    docTitle,
    sender,
    receivers,
    counterparties,
    primaryCounterparty,
    hasPdf,
    attachmentMissingNotice,
    signedAt: mail.date,
    raw: mail,
  };
}
