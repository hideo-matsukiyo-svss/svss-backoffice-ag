// 既存の「契約書情報一覧」を読めるか確認する。新しいデータベースは作らない。

import { fetchContractRecords } from './mastra/shared/contracts/store.js';
import { contractsDbId } from './mastra/shared/contracts/store.js';

async function main() {
  const id = contractsDbId();
  if (!id) throw new Error('NOTION_CONTRACTS_DB が未設定です');
  const records = await fetchContractRecords();
  const named = records.filter((record) => record.title).length;
  const reviewed = records.filter((record) => record.status !== '要確認').length;
  console.log(`契約書情報一覧を読みました: ${records.length}件（契約名あり ${named}件、登録ステータスあり ${reviewed}件）`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
