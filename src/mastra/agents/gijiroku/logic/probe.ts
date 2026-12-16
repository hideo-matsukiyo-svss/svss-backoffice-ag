// 疎通試験（読み取りのみ）。会議を1件に絞り、人が共有リンクと照合できる最小限だけを出す。
// キー・文字起こし全文・録画URLは出さない。末尾の本文は showTail のときだけ画面に出す。

import type { CirclebackMeeting, TranscriptSegment } from '../../../shared/circleback/client.js';
import { domainOf, type Classification } from './classify.js';

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function toJst(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '(不明)';
  return new Date(t + JST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
}

/** JST の "YYYY-MM-DD HH:mm" を UTC ISO へ */
export function jstToIso(jst: string): string {
  const m = jst.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/);
  if (!m) throw new Error(`日時は "YYYY-MM-DD HH:mm"（JST）で指定してください: ${jst}`);
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - JST_OFFSET_MS;
  return new Date(utc).toISOString();
}

/** 開催予定時刻の前後で作成された会議を、会議名の手がかりで絞る */
export function pickCandidates(
  meetings: CirclebackMeeting[],
  q: { aroundIso: string; windowMinutes?: number; nameIncludes?: string },
): CirclebackMeeting[] {
  const center = Date.parse(q.aroundIso);
  const win = (q.windowMinutes ?? 90) * 60 * 1000;
  const needle = q.nameIncludes?.normalize('NFKC').toLowerCase();
  return meetings.filter((m) => {
    const t = Date.parse(m.createdAt);
    if (!Number.isFinite(t) || Math.abs(t - center) > win) return false;
    return !needle || m.name.normalize('NFKC').toLowerCase().includes(needle);
  });
}

export function formatProbe(
  meeting: CirclebackMeeting,
  transcript: TranscriptSegment[],
  classification: Classification,
  opts: { showTail?: boolean } = {},
): string {
  const attendees = (meeting.attendees ?? []).map((a) => {
    const d = domainOf(a.email);
    return `${a.name ?? '(名前なし)'}${d ? ` @${d}` : ''}`;
  });
  const chars = transcript.reduce((n, s) => n + (s.text?.length ?? 0), 0);
  const last = transcript[transcript.length - 1];
  const lines = [
    `会議ID: ${meeting.id}`,
    `会議名: ${meeting.name}`,
    `createdAt(JST): ${toJst(meeting.createdAt)} ※開始時刻かは未確認。カレンダーと目視で照合`,
    `長さ: ${meeting.duration != null ? `${Math.round(meeting.duration / 60)}分` : '(不明)'}`,
    `参加者(${attendees.length}): ${attendees.join(' / ') || '(なし)'}`,
    `録画: ${meeting.recordingUrl ? 'あり' : 'なし'}`,
    `文字起こし: ${transcript.length}区間 / ${chars}文字` +
      (last ? ` / 最終区間 ${Math.round(last.timestamp)}秒 ${last.speaker}` : ''),
    `振り分け: ${describe(classification)}`,
  ];
  if (opts.showTail) {
    lines.push('--- 末尾3区間（画面のみ。保存しない）---');
    for (const s of transcript.slice(-3)) lines.push(`[${Math.round(s.timestamp)}s] ${s.speaker}: ${s.text}`);
  }
  return lines.join('\n');
}

export function describe(c: Classification): string {
  if (c.kind === 'client') {
    const extra = c.unmatchedDomains.length ? `（未登録ドメイン: ${c.unmatchedDomains.join(', ')}）` : '';
    return `顧客MTG → Meeting Notes / ${c.clients.map((x) => x.name).join(', ')} [${c.basis.join(' / ')}]${extra}`;
  }
  if (c.kind === 'internal') return `社内MTG → ミーティング [${c.basis.join(' / ')}]`;
  return `保留: ${c.reason}${c.externalDomains.length ? `（社外ドメイン: ${c.externalDomains.join(', ')}）` : ''}`;
}
