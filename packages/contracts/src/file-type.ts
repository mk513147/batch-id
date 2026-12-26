import type { Size } from './crop.ts';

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

export interface PhotoHeader extends Size {
  format: PhotoFormat;
  /** Where the header ends, in bytes from the start of the file. */
  end: number;
}

/** Reads a photo's size from the start of its file, without decoding it. Undefined if that is not possible. */
export function readPhotoStart(start: Uint8Array): PhotoHeader | undefined {
  const format = detectFormat(start);
  const view = new DataView(start.buffer, start.byteOffset, start.byteLength);
  try {
    if (format === 'jpeg') return readJpeg(view);
    if (format === 'png') return { format, width: view.getUint32(16), height: view.getUint32(20), end: 33 };
    if (format === 'webp') return readWebp(view);
  } catch (error) {
    // Reading past the end.
    if (!(error instanceof RangeError)) throw error;
  }
  return undefined;
}

function readJpeg(view: DataView): PhotoHeader | undefined {
  let size: Size | undefined;
  let at = 2;
  for (;;) {
    if (view.getUint8(at) !== 0xff) return undefined;
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xda) return size && { format: 'jpeg', ...size, end: at };
    // The frame headers, without the other markers in their range: tables and arithmetic coding.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      size = { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    at += 2 + view.getUint16(at + 2);
  }
}

function readWebp(view: DataView): PhotoHeader | undefined {
  const uint24 = (at: number) => view.getUint16(at, true) + (view.getUint8(at + 2) << 16);
  const found = (width: number, height: number): PhotoHeader => ({ format: 'webp', width, height, end: 30 });
  switch (view.getUint32(12)) {
    case 0x56503858: // VP8X: with transparency, a colour profile or other extras
      return found(uint24(24) + 1, uint24(27) + 1);
    case 0x5650384c: { // VP8L: lossless
      const bits = view.getUint32(21, true);
      return found((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    case 0x56503820: // VP8: lossy
      return found(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    default:
      return undefined;
  }
}
