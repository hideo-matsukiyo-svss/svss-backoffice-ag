import assert from 'node:assert';
import { runCloudsignBatch } from './cloudsign.js';
import { MOCK_CLOUDSIGN_MAILS } from '../data/mailbox.mock.js';
import { MOCK_PARTNERS } from '../data/partners.mock.js';
import type { DriveClient, DriveChild } from '../tools/cloudsign/drive-store.js';
import type { FetchedMail } from '../../../shared/google/gmail.js';
import type { GoldRecord } from '../../../shared/gold/writer.js';

let passed = 0;
function check(label: string, cond: boolean, extra?: unknown) {
  if (!cond) {
    console.error(`✗ ${label}`, extra ?? '');
    throw new assert.AssertionError({ message: label });
  }
  console.log(`✓ ${label}`);
  passed++;
}

function mockDrive(): DriveClient & { uploads: string[] } {
  const tree: Record<string, DriveChild[]> = {
    '1QjDICElGr1BF3BDj1L3SZRIEYKT08rj3': [],
    '1bUSUbSnXVl2YwOG1mSJVJKxNrdSHW0u6': [],
    '1xF9Nx_8v4vFb5eULOJxUTDDpHGiCKF4-': [
      { id: 'p10', name: 'P10_トラスティパートナーズ', isFolder: true },
    ],
    p10: [{ id: 'p10c', name: '20_Contract', isFolder: true }],
    p10c: [],
  };
  const uploads: string[] = [];
  let seq = 0;
  return {
    uploads,
    async listChildren(folderId) {
      return tree[folderId] ?? [];
    },
    async createFolder(name, parentId) {
      const id = `new${++seq}`;
      const child = { id, name, isFolder: true };
      tree[parentId] = [...(tree[parentId] ?? []), child];
      tree[id] = [];
      return { id, name };
    },
    async uploadPdf(name, parentId) {
      uploads.push(`${parentId}/${name}`);
      return { id: `f${++seq}`, webViewLink: `https://drive/${parentId}/${name}` };
    },
  };
}

const mails: FetchedMail[] = MOCK_CLOUDSIGN_MAILS.map((m, i) => ({
  ...m,
  id: `m${i}`,
  pdfContent: Buffer.from('PDF'),
}));

void (async () => {
  {
    const gold: string[] = [];
    const drive = mockDrive();
    const run = await runCloudsignBatch({
      source: 'mock',
      write: false,
      mails,
      partners: MOCK_PARTNERS,
      drive,
      goldExists: async (id) => gold.includes(id),
      writeGold: async (r: GoldRecord) => {
        gold.push(r.id);
        return { recorded: true };
      },
    });
    check('ドライランは write=false', run.write === false);
    check('ドライランは Slack なし', run.slack.length === 0);
    check('ドライランは Gold なし', gold.length === 0);
    check('ドライランは Drive なし', drive.uploads.length === 0);
    check(
      'ドライランは persist=dry_run',
      run.items.filter((i) => !i.skipped).every((i) => i.persistSkipped === 'dry_run'),
    );
  }

  {
    const gold: string[] = [];
    const drive = mockDrive();
    const run = await runCloudsignBatch({
      source: 'mock',
      write: true,
      mails,
      partners: MOCK_PARTNERS,
      drive,
      goldExists: async (id) => gold.includes(id),
      writeGold: async (r: GoldRecord) => {
        if (gold.includes(r.id)) return { recorded: false };
        gold.push(r.id);
        return { recorded: true };
      },
    });
    check('書き込み時は Slack あり', run.slack.length === 1 && run.slack[0].post);
    check('Gold は処理件数分', gold.length === run.items.filter((i) => !i.skipped).length);
    check('Drive に原本を書いた', drive.uploads.length >= 2, drive.uploads);
    check('Slack 文面に未配線と出ない', !run.slack[0].text.includes('未配線'));
  }

  {
    const gold = ['already'];
    const drive = mockDrive();
    const one: FetchedMail[] = [{ ...mails[0], id: 'dup' }];
    const first = await runCloudsignBatch({
      source: 'mock',
      write: true,
      mails: one,
      partners: MOCK_PARTNERS,
      drive,
      goldExists: async () => true,
      writeGold: async () => {
        gold.push('should-not');
        return { recorded: true };
      },
    });
    check('既存 Gold は再格納しない', drive.uploads.length === 0);
    check('既存は already_recorded', first.items[0].persistSkipped === 'already_recorded');
    check('既存は Slack なし', first.slack.length === 0);
  }

  {
    const gold: string[] = [];
    const drive: DriveClient = {
      async listChildren() {
        throw new Error('boom');
      },
      async createFolder() {
        throw new Error('boom');
      },
      async uploadPdf() {
        throw new Error('boom');
      },
    };
    const run = await runCloudsignBatch({
      source: 'mock',
      write: true,
      mails: [mails[0]],
      partners: MOCK_PARTNERS,
      drive,
      goldExists: async () => false,
      writeGold: async (r) => {
        gold.push(r.id);
        return { recorded: true };
      },
    });
    check('Drive 失敗時は Gold しない', gold.length === 0, gold);
    check('Drive 失敗は store_failed', run.items[0].persistSkipped === 'store_failed');
    check('Drive 失敗は Slack なし', run.slack.length === 0);
  }

  {
    const gold: string[] = [];
    const drive = mockDrive();
    const noPdf: FetchedMail[] = [{ ...mails[0], pdfContent: undefined }];
    const run = await runCloudsignBatch({
      source: 'mock',
      write: true,
      mails: noPdf,
      partners: MOCK_PARTNERS,
      drive,
      goldExists: async () => false,
      writeGold: async (r) => {
        gold.push(r.id);
        return { recorded: true };
      },
    });
    check('PDFバイトなしは Gold しない', gold.length === 0);
    check('PDFバイトなしは no_pdf_bytes', run.items[0].persistSkipped === 'no_pdf_bytes');
  }

  console.log(`\n✅ 全 ${passed} アサーション パス`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
