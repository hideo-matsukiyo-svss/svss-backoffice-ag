// Node の --env-file は行末コメントを削らない。値の後ろに # があるとトークンやIDが壊れる。

export function env(name: string): string | undefined {
  const raw = process.env[name];
  if (raw == null) return undefined;
  const v = raw.split('#')[0].trim();
  return v.length > 0 ? v : undefined;
}
