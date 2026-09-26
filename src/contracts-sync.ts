import { syncIntakeFolder } from './mastra/shared/contracts/intake.js';

async function main() {
  const result = await syncIntakeFolder();
  console.log(result.note);
  console.log(`PDF ${result.seen}件 / 契約一覧へ書いた ${result.saved}件`);
  if (result.note.includes('未設定')) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
