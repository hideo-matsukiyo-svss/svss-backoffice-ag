import type { AskerRole, KbEntry } from '../data/kb.js';

const ROLE_RANK: Record<AskerRole, number> = {
  ゲスト: 0,
  BP: 1,
  社員: 2,
  ディレクター: 3,
  経理: 3,
  法務: 3,
};

const SENSITIVE = /給与|年収|単価|評価|賞与|個人口座/;

export function roleAllowed(asker: AskerRole, entry: KbEntry): boolean {
  return ROLE_RANK[asker] >= ROLE_RANK[entry.minRole];
}

export function looksSensitive(question: string): boolean {
  return SENSITIVE.test(question);
}

export function refuseTarget(asker: AskerRole): { name: string; reason: string } {
  if (asker === 'ゲスト' || asker === 'BP') {
    return { name: 'オンボ担当（松清）', reason: 'この情報は担当者限りです' };
  }
  return { name: '経理（白井）または法務（松清）', reason: 'この情報は担当者限りです' };
}

export function suggestPerson(question: string): string {
  if (/請求|経理|仕訳|MF/.test(question)) return '宮田／白井（経理）';
  if (/契約|法務|クラウドサイン/.test(question)) return '松清（法務）';
  if (/オンボ|会社|ディレクター/.test(question)) return '松清（オンボ）';
  return '松清';
}
