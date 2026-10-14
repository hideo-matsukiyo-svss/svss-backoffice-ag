// 承認済みの台帳を、クラウド会計の本登録にする。科目IDが無い仕訳は送らない。

import type { JournalPoster, LedgerItem } from './confirm.js';
import type { AccountingClient } from './mf-client.js';
import { buildJournalRequest, type MfJournalDraft } from './mf-journal.js';

export function createMfPoster(args: {
  client: AccountingClient;
  draftOf: (key: string) => MfJournalDraft | undefined;
  loadVoucher: (item: LedgerItem) => Promise<{ fileName: string; bytes: Uint8Array } | null>;
}): JournalPoster {
  return {
    async find(key) {
      const draft = args.draftOf(key);
      if (!draft) return null;
      return args.client.listByMemo(key, draft.transactionDate);
    },
    async postJournal(item) {
      if (!item.mf) throw new Error('科目IDがありません');
      return args.client.postJournal(buildJournalRequest(item.key, item.mf));
    },
    async attachVoucher(journalId, item) {
      const file = await args.loadVoucher(item);
      if (!file?.bytes.byteLength) throw new Error('証憑ファイルがありません');
      await args.client.attachVoucher(journalId, file.fileName, file.bytes);
    },
  };
}
