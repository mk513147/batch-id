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

/** A name for a final photo that every operating system accepts. */
export function outputName(photoName: string, format: string): string {
  const base = photoName
    .replace(/\.[^.]*$/, '')
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')
    // Hidden on some systems, and refused by Windows at the end.
    .replace(/^[. ]+|[. ]+$/g, '');
  const reserved = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base);
  return `${reserved ? '_' : ''}${base || 'photo'}.${format === 'jpeg' ? 'jpg' : format}`;
}

/** Numbers repeated names: photo.jpg, photo (2).jpg. Upper and lower case count as the same. */
export function uniqueNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    let unique = name;
    for (let copy = 2; taken.has(unique.toLowerCase()); copy++) unique = `${name.slice(0, dot)} (${copy})${name.slice(dot)}`;
    taken.add(unique.toLowerCase());
    return unique;
  });
}
