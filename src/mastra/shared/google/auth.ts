import fs from 'node:fs';
import { google } from 'googleapis';
import { env } from '../env.js';

export const GMAIL_SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'];
export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'];
export const SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets.readonly'];

export function googleKeyFile(): string | undefined {
  return env('GOOGLE_APPLICATION_CREDENTIALS');
}

export function googleImpersonate(): string | undefined {
  return env('GOOGLE_IMPERSONATE');
}

/** キーファイルとなりすまし先が揃っているときだけ実接続する。 */
export function googleEnabled(): boolean {
  const keyFile = googleKeyFile();
  const subject = googleImpersonate();
  return !!keyFile && !!subject && fs.existsSync(keyFile);
}

export function googleAuth(scopes: string[], subject = googleImpersonate()) {
  const keyFile = googleKeyFile();
  if (!keyFile || !subject) {
    throw new Error(
      'Google 接続が未設定です（GOOGLE_APPLICATION_CREDENTIALS と GOOGLE_IMPERSONATE）',
    );
  }
  if (!fs.existsSync(keyFile)) {
    throw new Error(`Google サービスアカウントの JSON が見つかりません: ${keyFile}`);
  }
  const credentials = JSON.parse(fs.readFileSync(keyFile, 'utf8')) as {
    client_email?: string;
    private_key?: string;
    private_key_id?: string;
  };
  if (!credentials.client_email || !credentials.private_key) {
    throw new Error('サービスアカウントの JSON に client_email または private_key がありません');
  }
  return new google.auth.JWT({
    email: credentials.client_email,
    key: credentials.private_key,
    keyId: credentials.private_key_id,
    scopes,
    subject,
  });
}
