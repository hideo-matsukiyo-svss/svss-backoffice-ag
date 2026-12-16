// Circleback 公式API（読み取りのみ）。https://circleback.ai/docs/api
// キーは CIRCLEBACK_API_KEY。1Password から `op run` で渡し、ファイルに置かない。
// 本文・文字起こし・録画URLはログに出さない。エラーにも本文を載せない。

import { env } from '../env.js';

const BASE = 'https://circleback.ai/api';

export type CirclebackAttendee = {
  name?: string;
  email?: string;
  companyName?: string;
  isCalendarEventOrganizer?: boolean;
};

export type CirclebackMeeting = {
  id: string | number;
  name: string;
  createdAt: string;
  duration?: number;
  url?: string;
  recordingUrl?: string | null;
  icalUid?: string;
  attendees?: CirclebackAttendee[];
  notes?: string;
  calendarEvent?: { icalUid?: string; platform?: string; platformId?: string } | null;
};

export type TranscriptSegment = { speaker: string; text: string; timestamp: number };

export type CirclebackClient = {
  listMeetings(q: { createdAtGte?: string; createdAtLte?: string; ownership?: 'Mine' | 'Shared' | 'All' }): Promise<CirclebackMeeting[]>;
  getMeeting(id: string): Promise<CirclebackMeeting>;
  getTranscript(id: string): Promise<TranscriptSegment[]>;
};

export function circlebackEnabled(): boolean {
  return !!env('CIRCLEBACK_API_KEY');
}

type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createCirclebackClient(
  opts: { apiKey?: string; fetch?: FetchLike; maxRetries?: number } = {},
): CirclebackClient {
  const key = opts.apiKey ?? env('CIRCLEBACK_API_KEY');
  if (!key) throw new Error('CIRCLEBACK_API_KEY が未設定です（1Password から op run で渡す）');
  const doFetch = opts.fetch ?? (fetch as unknown as FetchLike);
  const maxRetries = opts.maxRetries ?? 3;

  async function get(path: string): Promise<{ body: unknown; next?: string }> {
    for (let attempt = 0; ; attempt++) {
      const res = await doFetch(path.startsWith('http') ? path : `${BASE}${path}`, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      });
      if (res.status === 429 && attempt < maxRetries) {
        const wait = Number(res.headers.get('retry-after') ?? '5');
        await sleep((Number.isFinite(wait) ? wait : 5) * 1000);
        continue;
      }
      // 本文はキーや会議内容を含みうるので載せない
      if (res.status === 401 || res.status === 403) throw new Error(`Circleback 認証エラー (${res.status})`);
      if (res.status === 404) throw new Error('Circleback 対象なし (404)');
      if (res.status < 200 || res.status >= 300) throw new Error(`Circleback 応答エラー (${res.status})`);
      const link = res.headers.get('link') ?? '';
      const next = link.match(/<([^>]+)>;\s*rel="next"/)?.[1];
      return { body: await res.json(), next };
    }
  }

  return {
    async listMeetings(q) {
      const params = new URLSearchParams();
      params.set('ownership', q.ownership ?? 'All');
      if (q.createdAtGte) params.set('createdAtGte', q.createdAtGte);
      if (q.createdAtLte) params.set('createdAtLte', q.createdAtLte);
      const out: CirclebackMeeting[] = [];
      let path: string | undefined = `/meetings?${params}`;
      for (let page = 0; path && page < 20; page++) {
        const { body, next } = await get(path);
        out.push(...(body as CirclebackMeeting[]));
        path = next;
      }
      return out;
    },
    async getMeeting(id) {
      return (await get(`/meeting/${encodeURIComponent(id)}`)).body as CirclebackMeeting;
    },
    async getTranscript(id) {
      return (await get(`/meeting/${encodeURIComponent(id)}/transcript`)).body as TranscriptSegment[];
    },
  };
}
