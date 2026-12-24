const MAX_LENGTH = 255;

/** Keeps a name for display only: no folders, control characters or invisible direction marks. */
export function displayName(encoded: string): string {
  let name: string;
  try {
    name = decodeURIComponent(encoded);
  } catch {
    name = '';
  }
  const base = name.split(/[/\\]/).at(-1) ?? '';
  const clean = base.toWellFormed().replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  return [...clean].slice(0, MAX_LENGTH).join('') || 'Unnamed file';
}
