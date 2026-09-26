// 立替フォルダの前回との差。増えたファイルと、中身のハッシュが変わったファイルだけを返す。

export type DriveSnap = {
  fileId: string;
  fileName: string;
  sha256?: string;
};

export type DriveChange = DriveSnap & { change: 'added' | 'updated' };

export function diffDriveFiles(previous: DriveSnap[], current: DriveSnap[]): DriveChange[] {
  const before = new Map(previous.map((file) => [file.fileId, file]));
  const changes: DriveChange[] = [];
  for (const file of current) {
    const prior = before.get(file.fileId);
    if (!prior) {
      changes.push({ ...file, change: 'added' });
      continue;
    }
    if (prior.sha256 && file.sha256 && prior.sha256 !== file.sha256) {
      changes.push({ ...file, change: 'updated' });
    }
  }
  return changes;
}

/** 基準が無い日は候補を作らず、いまの一覧を基準にする。 */
export function driveChanges(args: {
  hasBaseline: boolean;
  previous: DriveSnap[];
  current: DriveSnap[];
}): { changes: DriveChange[]; savedBaseline: boolean } {
  if (!args.hasBaseline) return { changes: [], savedBaseline: true };
  return { changes: diffDriveFiles(args.previous, args.current), savedBaseline: false };
}
