import { cleanName } from '@batch-id/contracts';

/** Reads the name of an uploaded file from its header. */
export function displayName(encoded: string): string {
  let name: string;
  try {
    name = decodeURIComponent(encoded);
  } catch {
    name = '';
  }
  return cleanName(name);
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
