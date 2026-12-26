export type PhotoFormat = 'jpeg' | 'png' | 'webp';

/** How many bytes `detectFormat` needs. */
export const SIGNATURE_BYTES = 12;

/** Identifies a file by its content. Names and browser-supplied types are never trusted. */
export function detectFormat(start: Uint8Array): PhotoFormat | 'zip' | undefined {
  const text = (from: number, to: number) => String.fromCharCode(...start.subarray(from, to));
  if (text(0, 3) === '\xff\xd8\xff') return 'jpeg';
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp';
  if (text(0, 4) === 'PK\x03\x04') return 'zip';
  return undefined;
}
