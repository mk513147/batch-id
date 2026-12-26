import { readPhotoStart, type PhotoFormat, type PhotoHeader, type Size } from '@batch-id/contracts';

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
  const header = readPhotoStart(file);
  if (!header || header.width < 1 || header.height < 1 || !isComplete(file, header)) throw new PhotoError('unreadable');
  const { format, width, height } = header;
  if (width * height > MAX_PIXELS) throw new PhotoError('too_many_pixels');
  return { format, width, height };
}

/** False if the end is missing, as after an interrupted copy. Safari would show the missing part grey. */
function isComplete(file: Uint8Array, header: PhotoHeader): boolean {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (header.format === 'jpeg') {
    // Searched from the end, but not in the headers: a small preview in them has an end marker of its own.
    for (let end = view.byteLength - 2; end > header.end; end--) if (view.getUint16(end) === 0xffd9) return true;
    return false;
  }
  if (header.format === 'webp') return view.getUint32(4, true) + 8 <= view.byteLength;
  for (let at = 8; at + 12 <= view.byteLength; at += 12 + view.getUint32(at)) {
    if (view.getUint32(at + 4) === 0x49454e44) return true;
  }
  return false;
}
