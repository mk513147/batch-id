import { detectFormat, type PhotoFormat, type Size } from '@batch-id/contracts';

/** About 260 MB in memory when decoded. Covers 64-megapixel phone cameras. */
export const MAX_PIXELS = 65_000_000;

/** `failed`: not the photo's fault, so trying again can help. */
export type PhotoProblem = 'unreadable' | 'too_many_pixels' | 'failed';

export class PhotoError extends Error {
  readonly reason: PhotoProblem;

  constructor(reason: PhotoProblem) {
    super(reason);
    this.reason = reason;
  }
}

/** Checks an untrusted photo without decoding it, because decoding a very large one could crash the page. */
export function readPhotoHeader(file: Uint8Array): Size & { format: PhotoFormat } {
  const format = detectFormat(file);
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let size: Size | undefined;
  try {
    if (format === 'jpeg') size = jpegSize(view);
    if (format === 'png') size = pngSize(view);
    if (format === 'webp') size = webpSize(view);
  } catch (error) {
    // Reading past the end of the file.
    if (!(error instanceof RangeError)) throw error;
  }
  if (!size || !format || format === 'zip' || size.width < 1 || size.height < 1) throw new PhotoError('unreadable');
  if (size.width * size.height > MAX_PIXELS) throw new PhotoError('too_many_pixels');
  return { ...size, format };
}

// Each of these also refuses a file whose end is missing, as after an interrupted copy. Safari would show
// it with the missing part grey.

function jpegSize(view: DataView): Size | undefined {
  let size: Size | undefined;
  let at = 2;
  for (;;) {
    if (view.getUint8(at) !== 0xff) return undefined;
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xda) break;
    // The frame headers, without the other markers in their range: tables and arithmetic coding.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      size = { height: view.getUint16(at + 5), width: view.getUint16(at + 7) };
    }
    at += 2 + view.getUint16(at + 2);
  }
  // Searched from the end, but not in the headers: a small preview in them has an end marker of its own.
  for (let end = view.byteLength - 2; end > at; end--) if (view.getUint16(end) === 0xffd9) return size;
  return undefined;
}

function pngSize(view: DataView): Size | undefined {
  for (let at = 8; ; at += 12 + view.getUint32(at)) {
    if (view.getUint32(at + 4) !== 0x49454e44) continue;
    return at + 12 <= view.byteLength ? { width: view.getUint32(16), height: view.getUint32(20) } : undefined;
  }
}

function webpSize(view: DataView): Size | undefined {
  if (view.getUint32(4, true) + 8 > view.byteLength) return undefined;
  const uint24 = (at: number) => view.getUint16(at, true) + (view.getUint8(at + 2) << 16);
  switch (view.getUint32(12)) {
    case 0x56503858: // VP8X: with transparency, a colour profile or other extras
      return { width: uint24(24) + 1, height: uint24(27) + 1 };
    case 0x5650384c: { // VP8L: lossless
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case 0x56503820: // VP8: lossy
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    default:
      return undefined;
  }
}
