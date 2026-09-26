// 根拠不足のとき、ルールで担当へメンションする。IDが無いときは表示名のまま。

import { env } from '../../../shared/env.js';
import { suggestPerson } from './disclosure.js';

export type MentionMap = {
  keiri: string[];
  houmu: string[];
  onbo: string[];
  fallback: string[];
};

export function parseIdList(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => /^[UW][A-Z0-9]+$/i.test(id));
}

export function mentionMapFromEnv(): MentionMap {
  return {
    keiri: parseIdList(env('QA_MENTION_KEIRI')),
    houmu: parseIdList(env('QA_MENTION_HOUMU')),
    onbo: parseIdList(env('QA_MENTION_ONBO')),
    fallback: parseIdList(env('QA_MENTION_DEFAULT')),
  };
}

export function mentionIdsFor(question: string, map: MentionMap): string[] {
  if (/請求|経理|仕訳|MF/.test(question) && map.keiri.length) return map.keiri;
  if (/契約|法務|クラウドサイン/.test(question) && map.houmu.length) return map.houmu;
  if (/オンボ|会社|ディレクター/.test(question) && map.onbo.length) return map.onbo;
  if (map.fallback.length) return map.fallback;
  if (map.onbo.length) return map.onbo;
  return [];
}

/** Slack に出す宛先。IDがあれば <@U...>、無ければ担当名。 */
export function mentionLine(question: string, map: MentionMap): string {
  const ids = mentionIdsFor(question, map);
  if (ids.length === 0) return suggestPerson(question);
  return ids.map((id) => `<@${id}>`).join(' ');
}
