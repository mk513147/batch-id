const MAX_NAME_LENGTH = 255;

/** Keeps a name for display only: no folders, control characters or invisible direction marks. */
export function cleanName(path: string): string {
  const base = path.split(/[/\\]/).at(-1) ?? '';
  const clean = base.toWellFormed().replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  return [...clean].slice(0, MAX_NAME_LENGTH).join('') || 'Unnamed file';
}
