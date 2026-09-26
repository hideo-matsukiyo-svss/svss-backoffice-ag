// 手作業や他ツールで捺印したPDFを、指定フォルダから契約一覧へ入れる。
// フォルダIDが無いときは何もしない。Driveの委任が無い環境では失敗を呼び出し側が受ける。

import { env } from '../env.js';
import { createDriveClient } from '../google/drive.js';
import { recordsFromIntake, type ContractRecord, type IntakeFile } from './ledger.js';
import { upsertContract } from './store.js';

export function intakeFolderId(raw = env('CONTRACT_INTAKE_FOLDER_ID')): string {
  return raw ?? '';
}

export async function syncIntakeFolder(opts: {
  folderId?: string;
  files?: IntakeFile[];
  save?: (record: ContractRecord) => Promise<{ saved: boolean }>;
} = {}): Promise<{ seen: number; saved: number; note: string }> {
  const folderId = opts.folderId ?? intakeFolderId();
  if (!folderId && !opts.files) {
    return { seen: 0, saved: 0, note: 'CONTRACT_INTAKE_FOLDER_ID が未設定です' };
  }
  const files = opts.files ?? await createDriveClient().listChildren(folderId);
  const records = recordsFromIntake(files);
  const save = opts.save ?? upsertContract;
  let saved = 0;
  for (const record of records) {
    const result = await save(record);
    if (result.saved) saved += 1;
  }
  return {
    seen: records.length,
    saved,
    note: records.length === 0 ? 'PDFはありません' : `${records.length}件のPDFを確認しました`,
  };
}
