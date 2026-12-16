import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, open, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { env } from '../../../shared/env.js';
import { ACCOUNTING_ORIGIN, createAccountingClient, exchangeApiKey } from '../logic/intake/mf-client.js';
import { pdfPlainText } from '../logic/intake/pdf-text.js';
import { readInvoiceFields } from '../logic/intake/invoice-fields.js';
import { AttachmentRejected, choiceRequest, originalHash, registerDriveInvoice, type Choice, type State } from '../logic/intake/drive-invoice-post.js';

const id = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const side = z.object({
  accountId: z.string().min(1), taxId: z.string().min(1), amount: z.number().int().positive(),
  invoiceKind: z.enum(['INVOICE_KIND_NOT_TARGET', 'INVOICE_KIND_QUALIFIED', 'INVOICE_KIND_UNQUALIFIED_80',
    'INVOICE_KIND_UNQUALIFIED_70', 'INVOICE_KIND_UNQUALIFIED_50', 'INVOICE_KIND_UNQUALIFIED_30', 'INVOICE_KIND_UNQUALIFIED']),
  subAccountId: z.string().min(1).optional(),
}).strict();
const source = z.object({ officeCode: z.string().regex(/^\d{4}-\d{4}$/), folderId: id, fileId: id }).strict();
const choiceSchema = source.extend({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  draft: z.object({ transactionDate: z.string(), remark: z.string().min(1), debit: side, credit: side }).strict(),
}).strict();
const fileRecord = z.object({ id, name: z.string().min(1), mimeType: z.literal('application/pdf'), parents: z.array(id), trashed: z.boolean().optional(), size: z.string().regex(/^\d+$/) });

function setting(key: string) {
  const value = env(key);
  if (!value) throw new Error(key + ' が未設定です');
  return value;
}

async function original(folderId: string, fileId: string) {
  const token = setting('GOOGLE_DRIVE_ACCESS_TOKEN');
  const endpoint = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId);
  const options = { headers: { Authorization: 'Bearer ' + token }, redirect: 'error' as const, signal: AbortSignal.timeout(20_000) };
  const metadata = await fetch(endpoint + '?supportsAllDrives=true&fields=id,name,mimeType,parents,trashed,size', options);
  if (!metadata.ok) throw new Error('DriveのPDF情報を取得できません（HTTP ' + metadata.status + '）');
  const file = fileRecord.parse(await metadata.json());
  if (file.id !== fileId || file.trashed || !file.parents.includes(folderId) || Number(file.size) > 10_000_000) {
    throw new Error('指定フォルダの原本PDFを確認できません');
  }
  const media = await fetch(endpoint + '?supportsAllDrives=true&alt=media', options);
  if (!media.ok) throw new Error('Driveの原本PDFを取得できません（HTTP ' + media.status + '）');
  return { name: file.name, bytes: new Uint8Array(await media.arrayBuffer()) };
}
const mfSide = z.object({
  account_id: z.string(), tax_id: z.string(), value: z.number().int(),
  invoice_kind: side.shape.invoiceKind, sub_account_id: z.string().nullish().transform(v => v ?? undefined),
});
const mfJournal = z.object({
  id: z.string().min(1), transaction_date: z.string(), memo: z.string().nullish(),
  branches: z.array(z.object({ remark: z.string(), debitor: mfSide, creditor: mfSide })),
  voucher_file_ids: z.array(z.union([z.string().min(1), z.object({ file_id: z.string().min(1) }).transform(v => v.file_id)])),
}).transform(j => ({ id: j.id, date: j.transaction_date, memo: j.memo ?? undefined, branches: j.branches, voucherIds: j.voucher_file_ids }));
// List rows on manual/AI-OCR journals can have different fields; read the minimum
// needed for amount comparison, while continuing to require all fields on our own journal.
const listRow = z.object({
  id: z.string().min(1), transaction_date: z.string(), memo: z.string().nullish(),
  branches: z.array(z.object({ debitor: z.object({ value: z.number().int().nonnegative() }) })).min(1),
});
const stateSchema = z.object({
  approval: z.string().regex(/^[a-f0-9]{64}$/),
  phase: z.enum(['posting', 'posted', 'attaching', 'complete']),
  journalId: z.string().min(1).optional(), voucherId: z.string().min(1).optional(),
}).strict().refine(s => ((s.phase === 'posting') !== Boolean(s.journalId))
  && ((s.phase === 'complete') === Boolean(s.voucherId)));

async function commit(choice: Choice, approved: string) {
  const folder = setting('KEIRI_VENDOR_INVOICE_FOLDER_ID');
  const office = setting('MF_OFFICE_CODE');
  if (choice.folderId !== folder || choice.officeCode !== office) throw new Error('承認案のフォルダ・MF事業者が実行設定と違います');
  const { approval, body } = choiceRequest(choice);
  if (approved !== approval) throw new Error('承認コードが一致しません');
  const { accessToken } = await exchangeApiKey(setting('MF_API_KEY'));
  const client = createAccountingClient({ officeCode: office, accessToken });
  const dir = resolve('.data/drive-vendor-invoice');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const statePath = resolve(dir, office + '.json');
  const lockPath = statePath + '.lock';
  // All PDFs for this office share one lock so two same-amount runs cannot race.
  const lock = await open(lockPath, 'wx', 0o600);
  try {
    async function loadStates() {
      try {
        return z.record(z.string(), stateSchema).parse(JSON.parse(await readFile(statePath, 'utf8')));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
        throw e;
      }
    }
    const key = createHash('sha256').update(choice.sha256).digest('hex');
    let states = await loadStates();
    const headers = { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' };
    function call(path: string, query: Record<string, string> = {}, input?: unknown) {
      const params = new URLSearchParams({ office_code: office, ...query });
      return fetch(ACCOUNTING_ORIGIN + '/api/v3/' + path + '?' + params, {
        headers, redirect: 'error', signal: AbortSignal.timeout(20_000),
        ...(input === undefined ? {} : { method: 'POST', body: JSON.stringify(input) }),
      });
    }
    async function get(journalId: string) {
      // MF returns encoded IDs. Reject path components but do not double-encode them.
      if (!/^(?:[A-Za-z0-9_+.-]|%[0-9a-fA-F]{2})+$/.test(journalId) || ['.', '..'].includes(decodeURIComponent(journalId))) throw new Error('MF仕訳IDが無効です');
      const r = await call('journals/' + journalId);
      if (!r.ok) throw new Error('MFの仕訳読み戻しに失敗しました（HTTP ' + r.status + '）');
      const raw = await r.json() as { journal?: unknown };
      const row = mfJournal.parse(raw.journal ?? raw);
      if (row.id !== journalId) throw new Error('読み戻した仕訳IDが一致しません');
      return row;
    }
    return await registerDriveInvoice(choice, approved, {
      loadOriginal: original, get,
      async list(start, end) {
        const found = [];
        const seen = new Set<string>();
        for (let page = 1; page <= 100; page++) {
          const r = await call('journals', { start_date: start, end_date: end, page: String(page), per_page: '1000' });
          if (!r.ok) throw new Error('MFの重複確認ができません（HTTP ' + r.status + '）');
          const batch = z.object({ journals: z.array(listRow), metadata: z.object({ total_pages: z.number().int().nonnegative() }) }).parse(await r.json());
          for (const j of batch.journals) {
            if (seen.has(j.id)) throw new Error('MFの照合ページが重複しました');
            seen.add(j.id);
            if (j.memo === body.journal.memo) found.push(await get(j.id));
            else if (j.branches.reduce((n, b) => n + b.debitor.value, 0) === choice.draft.debit.amount) {
              // Only potentially matching manual records are returned; full detail is never used to adopt them.
              found.push({ id: j.id, date: j.transaction_date, memo: j.memo ?? undefined, voucherIds: [],
                branches: body.journal.branches });
            }
          }
          if (page >= batch.metadata.total_pages) return found;
        }
        throw new Error('MFの照合ページ数が上限を超えました');
      },
      post: client.postJournal,
      async attach(journalId, name, bytes) {
        const r = await call('vouchers', {}, {
          journal_id: journalId,
          voucher_files: [{ file_name: name.slice(0, -4).slice(0, 251) + '.pdf', file_data: Buffer.from(bytes).toString('base64') }],
        });
        if ([400, 401, 403, 413, 415, 422].includes(r.status)) throw new AttachmentRejected('MFが添付を拒否しました（HTTP ' + r.status + '）');
        if (r.status !== 201) throw new Error('MFの添付結果を確認できません（HTTP ' + r.status + '）');
      },
      async loadState() { return states[key]; },
      async saveState(state: State) {
        states = { ...states, [key]: state };
        const temp = statePath + '.tmp';
        await writeFile(temp, JSON.stringify(states), { mode: 0o600, flag: 'wx' });
        await rename(temp, statePath);
      },
    });
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

export async function main(args: string[]) {
  const [mode, p, approval, ...extra] = args;
  if (!p || extra.length || !['inspect', 'plan', 'commit'].includes(mode)) throw new Error('使い方: inspect FILE_ID / plan CHOICE_JSON / commit CHOICE_JSON 承認コード');
  if (mode === 'inspect' && !approval) {
    const src = source.parse({ officeCode: setting('MF_OFFICE_CODE'), folderId: setting('KEIRI_VENDOR_INVOICE_FOLDER_ID'), fileId: p });
    const pdf = await original(src.folderId, src.fileId);
    console.log(JSON.stringify({ ...src, sha256: originalHash(pdf), evidence: readInvoiceFields(await pdfPlainText(pdf.bytes)) }, null, 2));
    return;
  }
  const data = choiceSchema.parse(JSON.parse(await readFile(p, 'utf8')));
  if (mode === 'plan' && !approval) {
    if (data.officeCode !== setting('MF_OFFICE_CODE') || data.folderId !== setting('KEIRI_VENDOR_INVOICE_FOLDER_ID')) throw new Error('事業者・フォルダが実行設定と違います');
    const plan = choiceRequest(data);
    const pdf = await original(data.folderId, data.fileId);
    if (originalHash(pdf) !== data.sha256) throw new Error('原本のハッシュが一致しません');
    console.log(JSON.stringify({ approval: plan.approval, officeCode: data.officeCode, fileId: data.fileId, sha256: data.sha256, ...plan.body }, null, 2));
    return;
  }
  if (mode === 'commit' && approval) { console.log(JSON.stringify(await commit(data, approval))); return; }
  throw new Error('実行方法を確認してください');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    // Validation issues can contain document or API payload details.
    console.error(error instanceof z.ZodError ? '入力またはAPI応答の形式を確認できません' : error instanceof Error ? error.message : '処理に失敗しました');
    process.exitCode = 1;
  });
}
