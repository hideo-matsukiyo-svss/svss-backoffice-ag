import { Readable } from 'node:stream';
import { google } from 'googleapis';
import { DRIVE_SCOPES, googleAuth } from './auth.js';

const FOLDER_MIME = 'application/vnd.google-apps.folder';

function toBuffer(content: Buffer | Uint8Array | string): Buffer {
  if (typeof content === 'string') return Buffer.from(content);
  return Buffer.from(content);
}

export function createDriveClient() {
  const auth = googleAuth(DRIVE_SCOPES);
  const drive = google.drive({ version: 'v3', auth });

  return {
    async listChildren(folderId: string): Promise<
      { id: string; name: string; isFolder: boolean }[]
    > {
      const out: { id: string; name: string; isFolder: boolean }[] = [];
      let pageToken: string | undefined;
      const q = `'${folderId.replace(/'/g, "\\'")}' in parents and trashed = false`;
      do {
        const res = await drive.files.list({
          q,
          pageToken,
          pageSize: 1000,
          fields: 'nextPageToken, files(id, name, mimeType)',
          supportsAllDrives: true,
          includeItemsFromAllDrives: true,
        });
        for (const f of res.data.files ?? []) {
          if (!f.id || !f.name) continue;
          out.push({
            id: f.id,
            name: f.name,
            isFolder: f.mimeType === FOLDER_MIME,
          });
        }
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken);
      return out;
    },

    async createFolder(
      name: string,
      parentId: string,
    ): Promise<{ id: string; name: string }> {
      const res = await drive.files.create({
        requestBody: {
          name,
          mimeType: FOLDER_MIME,
          parents: [parentId],
        },
        fields: 'id, name',
        supportsAllDrives: true,
      });
      const id = res.data.id;
      const folderName = res.data.name ?? name;
      if (!id) throw new Error(`Drive フォルダ作成に失敗: ${name}`);
      return { id, name: folderName };
    },

    async uploadPdf(
      name: string,
      parentId: string,
      content: Buffer | Uint8Array | string,
    ): Promise<{ id: string; webViewLink: string }> {
      const buf = toBuffer(content);
      const res = await drive.files.create({
        requestBody: {
          name,
          mimeType: 'application/pdf',
          parents: [parentId],
        },
        media: {
          mimeType: 'application/pdf',
          body: Readable.from(buf),
        },
        fields: 'id, webViewLink',
        supportsAllDrives: true,
      });
      const id = res.data.id;
      const webViewLink = res.data.webViewLink ?? '';
      if (!id) throw new Error(`Drive PDF アップロードに失敗: ${name}`);
      return { id, webViewLink };
    },
  };
}
