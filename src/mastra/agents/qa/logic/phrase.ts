// 回答してよいときだけ、根拠の文面を質問に合わせて短く言い換える。
// 開示の判断はしない。キーが無い、または失敗したときは元の文面のまま。

import { env } from '../../../shared/env.js';
import type { QaResult } from './answer.js';

const DEFAULT_MODEL = 'claude-haiku-4-5';

type MessageResponse = {
  content?: { type?: string; text?: string }[];
};

export async function phraseAnswer(
  result: QaResult,
  opts: { fetchImpl?: typeof fetch; apiKey?: string } = {},
): Promise<QaResult> {
  if (result.outcome !== '回答' || !result.sourceBody || !result.sourceTitle) return result;
  const apiKey = opts.apiKey ?? env('ANTHROPIC_API_KEY');
  if (!apiKey) return result;

  try {
    const text = await rewrite(result.question, result.sourceBody, apiKey, opts.fetchImpl ?? fetch);
    if (!text) return result;
    return { ...result, text };
  } catch (e) {
    console.error('[qa-phrase]', (e as Error).message);
    return result;
  }
}

async function rewrite(question: string, source: string, apiKey: string, fetchImpl: typeof fetch): Promise<string> {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: env('ANTHROPIC_MODEL') ?? DEFAULT_MODEL,
      max_tokens: 180,
      system: '根拠の文だけを使い、質問への返事を自然な日本語で2文以内に書く。根拠に無い事実、見出し、絵文字は足さない。',
      messages: [{ role: 'user', content: `質問: ${question}\n根拠: ${source}` }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}`);
  const json = (await res.json()) as MessageResponse;
  return json.content?.find((block) => block.type === 'text')?.text?.trim() ?? '';
}
