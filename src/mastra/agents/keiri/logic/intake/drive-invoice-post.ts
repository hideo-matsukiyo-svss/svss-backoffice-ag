import { createHash } from 'node:crypto';
import { buildJournalRequest, type MfJournalDraft, type MfJournalRequest } from './mf-journal.js';

export type Original = { name: string; bytes: Uint8Array };
export type Choice = { officeCode: string; folderId: string; fileId: string; sha256: string; draft: MfJournalDraft };
export type Journal = { id: string; date: string; memo?: string; branches: MfJournalRequest['journal']['branches']; voucherIds: string[] };
export type State = { approval: string; phase: 'posting' | 'posted' | 'attaching' | 'complete'; journalId?: string; voucherId?: string };
export type Posting = {
  loadOriginal(folderId: string, fileId: string): Promise<Original>;
  list(start: string, end: string): Promise<Journal[]>;
  get(id: string): Promise<Journal>;
  post(body: MfJournalRequest): Promise<{ journalId: string }>;
  attach(id: string, name: string, bytes: Uint8Array): Promise<void>;
  loadState(): Promise<State | undefined>;
  saveState(state: State): Promise<void>;
};
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const iso = (date: Date) => date.toISOString().slice(0, 10);

export function originalHash(original: Original): string {
  if (!original.name.toLowerCase().endsWith('.pdf') || original.bytes.length > 10_000_000
      || Buffer.from(original.bytes.subarray(0, 5)).toString() !== '%PDF-') {
    throw new Error('Driveの原本が対応するPDFではありません');
  }
  return hash(original.bytes);
}
export function choiceRequest(choice: Choice) {
  if (!/^\d{4}-\d{4}$/.test(choice.officeCode) || !/^[A-Za-z0-9_-]+$/.test(choice.folderId)
      || !/^[A-Za-z0-9_-]+$/.test(choice.fileId) || !/^[a-f0-9]{64}$/.test(choice.sha256)) {
    throw new Error('事業者番号・原本ID・PDFのSHA-256を確認してください');
  }
  const body = buildJournalRequest('drive_invoice|' + choice.sha256, choice.draft);
  const date = new Date(body.journal.transaction_date + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || iso(date) !== body.journal.transaction_date) throw new Error('計上日が無効です');
  const approval = hash(JSON.stringify([choice.officeCode, choice.folderId, choice.fileId, body]));
  return { approval, body, date };
}

function same(journal: Journal, body: MfJournalRequest) {
  const expected = body.journal;
  const side = (value: MfJournalRequest['journal']['branches'][number]['debitor']) =>
    [value.account_id, value.tax_id, value.value, value.invoice_kind, value.sub_account_id ?? null];
  const branches = (rows: typeof expected.branches) => rows.map(r => [r.remark, side(r.debitor), side(r.creditor)]);
  return journal.date === expected.transaction_date && journal.memo === expected.memo
    && JSON.stringify(branches(journal.branches)) === JSON.stringify(branches(expected.branches));
}

/** Call under an exclusive lock on this MF office and PDF hash. No write on ambiguous evidence. */
export async function registerDriveInvoice(choice: Choice, approved: string, deps: Posting): Promise<State> {
  const { approval, body, date } = choiceRequest(choice);
  if (approved !== approval) throw new Error('この仕訳案・原本に対する承認コードがありません');
  const pdf = await deps.loadOriginal(choice.folderId, choice.fileId);
  if (originalHash(pdf) !== choice.sha256) throw new Error('承認後に原本PDFが変わりました。再確認してください');
  let state = await deps.loadState();
  if (state && state.approval !== approval) throw new Error('同じ原本に別の処理履歴があります。MF側を確認してください');
  const save = (phase: State['phase'], journalId?: string, voucherId?: string) =>
    deps.saveState({ approval, phase, journalId, voucherId });
  let id = state?.journalId;
  if (!id) {
    const start = new Date(date); start.setUTCDate(start.getUTCDate() - 31);
    const end = new Date(date); end.setUTCDate(end.getUTCDate() + 31);
    const rows = await deps.list(iso(start), iso(end));
    const exact = rows.filter(row => row.memo === body.journal.memo);
    if (exact.length > 1 || (exact[0] && !same(exact[0], body))) throw new Error('同じ原本の仕訳情報が一致しません');
    id = exact[0]?.id;
    if (!id && state?.phase === 'posting') throw new Error('前回の仕訳登録結果が不明です。二重登録防止のため停止しました');
    if (!id && rows.some(row => row.branches.reduce((total, b) => total + b.debitor.value, 0) === choice.draft.debit.amount)) {
      throw new Error('前後31日に同額仕訳があります。手入力やAI-OCRとの重複を確認してください');
    }
    if (!id) {
      await save('posting');
      id = (await deps.post(body)).journalId;
      if (!id) throw new Error('MFから仕訳IDが返りませんでした');
    }
    await save('posted', id);
    state = { approval, phase: 'posted', journalId: id };
  }

  const journal = await deps.get(id);
  if (!same(journal, body)) throw new Error('MFの仕訳内容が承認された内容と一致しません');
  if (state?.phase === 'complete') {
    if (!state.voucherId || !journal.voucherIds.includes(state.voucherId)) throw new Error('確認済みの証憑がMFで見つかりません');
    return state;
  }
  // A fail-closed retry: only a proven rejection can return to 'posted'.
  // A timeout or an accepted upload whose readback failed must not be uploaded again automatically.
  if (state?.phase === 'attaching') throw new Error('前回のPDF添付結果が不明です。MFの証憑を確認してください');
  if (journal.voucherIds.length) throw new Error('既存の証憑があります。承認済みPDFとの一致を確認してください');
  await save('attaching', id);
  try {
    await deps.attach(id, pdf.name, pdf.bytes);
  } catch (error) {
    if (error instanceof AttachmentRejected) await save('posted', id);
    throw error;
  }
  const verified = await deps.get(id);
  if (!same(verified, body) || verified.voucherIds.length !== 1) throw new Error('仕訳・PDF添付の読み戻しを確認できません');
  const voucherId = verified.voucherIds[0];
  await save('complete', id, voucherId);
  return { approval, phase: 'complete', journalId: id, voucherId };
}
export class AttachmentRejected extends Error {}
