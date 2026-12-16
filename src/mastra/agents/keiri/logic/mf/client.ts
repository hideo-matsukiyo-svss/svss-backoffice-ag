// マネーフォワード クラウド会計 API の共通部分。APIキーはJWTに換えてから使う。
// IDはMFが返した形（URLエンコード済み）のまま送る。戻すと + や / を含むIDが通らない。

const EXCHANGE_URL = 'https://api.biz.moneyforward.com/auth/exchange';
export const ACCOUNTING_ORIGIN = 'https://api-accounting.moneyforward.com';

export type MfFetch = (input: string, init?: RequestInit) => Promise<Response>;

type TokenResponse = { access_token?: string; expires_in?: number };

export async function exchangeApiKey(apiKey: string, fetchImpl: MfFetch = fetch): Promise<{ accessToken: string; expiresIn: number }> {
  const response = await fetchImpl(EXCHANGE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) throw new Error(`MFのAPIキー交換に失敗しました (${response.status})`);
  const body = await response.json() as TokenResponse;
  if (!body.access_token) throw new Error('MFのアクセストークンがありません');
  return { accessToken: body.access_token, expiresIn: body.expires_in ?? 3600 };
}

export async function readError(response: Response): Promise<string> {
  const text = (await response.text()).replace(/\s+/g, ' ').slice(0, 180);
  return text ? `MFがエラーを返しました (${response.status}) ${text}` : `MFがエラーを返しました (${response.status})`;
}

export function mfId(id: string): string {
  if (!id.includes('%')) return id;
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}
