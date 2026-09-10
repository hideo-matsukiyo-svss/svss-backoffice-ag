/**
 * parser.ts の単体テスト（実データ・フィクスチャ）
 * 実行: npx tsx parser.test.ts
 * フィクスチャは実際のクラウドサイン完了メール（2026-07〜08）から作成。
 */
import assert from "node:assert";
import {
  classifyCloudSignMail,
  parseCompletion,
  type RawMail,
} from "./parser.js";

let passed = 0;
function check(label: string, cond: boolean, extra?: unknown) {
  if (!cond) {
    console.error(`✗ ${label}`, extra ?? "");
    throw new assert.AssertionError({ message: label });
  }
  passed++;
  console.log(`✓ ${label}`);
}

/* ============ フィクスチャ（実メール） ============ */

// A: 覚書（法人相手・iMARK）
const mailA: RawMail = {
  sender: "support@cloudsign.jp",
  subject: "「覚書_株式会社iMARK様_20260701 」の合意締結が完了しました",
  date: "2026-08-13T23:12:42Z",
  attachments: [{ filename: "覚書_株式会社iMARK様_20260701 .pdf", mimeType: "application/pdf" }],
  plaintextBody: [
    "松清秀雄様",
    "",
    "以下の書類の合意締結が完了したことについて、SVSS法務担当様より共有されました。",
    "",
    "タイトル：",
    "覚書_株式会社iMARK様_20260701",
    "",
    "書類の送信者：",
    "SVSS法務担当様（SVSS株式会社）",
    "legal@svss.ltd",
    "",
    "書類の受信者1：",
    "川面 友宏様",
    "Kawatsura.tomohiro@imark-tyo.co.jp",
    "",
    "※本メールはSVSS法務担当様の依頼により、クラウドサインよりお送りしております。",
    "---",
    "クラウドサイン https://www.cloudsign.jp",
  ].join("\n"),
};

// B: 業務委託（個人/フリーランス・出岡）
const mailB: RawMail = {
  sender: "support@cloudsign.jp",
  subject: "「【SVSS】業務委託契約書_出岡英俊様」の合意締結が完了しました",
  date: "2026-07-31T09:29:41Z",
  attachments: [{ filename: "【SVSS】業務委託契約書_出岡英俊様.pdf", mimeType: "application/pdf" }],
  plaintextBody: [
    "松清秀雄様",
    "",
    "以下の書類の合意締結が完了したことについて、SVSS法務担当様より共有されました。",
    "",
    "タイトル：",
    "【SVSS】業務委託契約書_出岡英俊様",
    "",
    "書類の送信者：",
    "SVSS法務担当様（SVSS株式会社）",
    "legal@svss.ltd",
    "",
    "書類の受信者1：",
    "出岡 英俊様",
    "izuoka@sessioninc.jp",
    "",
    "※本メールは送信専用です。",
    "---",
    "クラウドサイン https://www.cloudsign.jp",
  ].join("\n"),
};

// C: 却下通知（検知対象外）
const mailC: RawMail = {
  sender: "support@cloudsign.jp",
  subject: "「【SVSS】NDA_柳井 隆道様.docx」が却下されました",
  date: "2026-04-13T17:27:30Z",
  plaintextBody: "却下通知 [共有]\n松清秀雄 様\n書類がSVSS法務担当様により却下されました。\n【SVSS】NDA_柳井 隆道様.docx",
};

// D: 締結完了だがPDF添付なし（旧フォーマット・保留対象）
const mailD: RawMail = {
  sender: "support@cloudsign.jp",
  subject: "「【SVSS】覚書(Techtical様_202604)」の合意締結が完了しました",
  date: "2026-03-31T02:00:45Z",
  attachments: [],
  plaintextBody:
    "締結完了 [共有] - 添付されていません\n松清秀雄 様\n書類の合意締結が完了しました。\n本メールにはPDFファイルが添付されていません。\n2026/04/10 (金) 11:00までに下のボタンよりダウンロードをしてください。\n【SVSS】覚書(Techtical様_202604)",
};

// E: ノイズ（別送信者）
const mailE: RawMail = {
  sender: "notify@example.com",
  subject: "「テスト」の合意締結が完了しました",
  date: "2026-08-01T00:00:00Z",
  plaintextBody: "...",
};

/* ============ テスト ============ */

// 種別判定
check("A 完了と判定", classifyCloudSignMail(mailA) === "completion");
check("B 完了と判定", classifyCloudSignMail(mailB) === "completion");
check("C 却下と判定（除外）", classifyCloudSignMail(mailC) === "rejected");
check("D 完了と判定", classifyCloudSignMail(mailD) === "completion");
check("E 別送信者はother（除外）", classifyCloudSignMail(mailE) === "other");

// A: 法人相手のパース
const a = parseCompletion(mailA);
check("A タイトル", a.docTitle === "覚書_株式会社iMARK様_20260701", a.docTitle);
check("A 送信者=自社", a.sender.email === "legal@svss.ltd", a.sender);
check("A 送信者会社名", a.sender.company === "SVSS株式会社", a.sender.company);
check("A 受信者氏名", a.receivers[0]?.name === "川面 友宏", a.receivers[0]);
check("A 受信者メール(小文字化)", a.receivers[0]?.email === "kawatsura.tomohiro@imark-tyo.co.jp", a.receivers[0]?.email);
check("A 相手方ドメイン", a.primaryCounterparty?.domain === "imark-tyo.co.jp", a.primaryCounterparty);
check("A 相手方は企業ドメイン", a.primaryCounterparty?.isGeneric === false);
check("A PDF添付あり", a.hasPdf === true);
check("A 添付なし通知なし", a.attachmentMissingNotice === false);
check("A 締結日", a.signedAt === "2026-08-13T23:12:42Z");

// B: 個人/フリーランス
const b = parseCompletion(mailB);
check("B タイトル", b.docTitle === "【SVSS】業務委託契約書_出岡英俊様", b.docTitle);
check("B 受信者氏名", b.receivers[0]?.name === "出岡 英俊", b.receivers[0]);
check("B 相手方ドメイン", b.primaryCounterparty?.domain === "sessioninc.jp", b.primaryCounterparty);

// D: 添付なし（保留判定に使う）
const d = parseCompletion(mailD);
check("D 添付なし通知を検知", d.attachmentMissingNotice === true);
check("D PDFなし", d.hasPdf === false);
check("D タイトルは件名から補完", d.docTitle === "【SVSS】覚書(Techtical様_202604)", d.docTitle);

console.log(`\n✅ 全 ${passed} アサーション パス`);
