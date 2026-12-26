/**
 * Reads photos from untrusted ZIP files. Names in the archive are used only for display, so paths such as
 * "../../x" have no effect. Archives inside archives are never opened.
 */
import { cleanName, detectFormat, SIGNATURE_BYTES, type PhotoFormat } from '@batch-id/contracts';
import { crc32 } from './crc32.ts';

// A plan allows far fewer photos. This also leaves room for other files in the archive.
const MAX_ENTRIES = 2_000;
/** Bounds the memory used for the archive's file list, before any entry is checked. */
const MAX_DIRECTORY_BYTES = 1_000_000;
/** The fixed part of the record at the end of the file, and the longest comment after it. */
const END_BYTES = 22;
const MAX_COMMENT_BYTES = 0xffff;
const [ENCRYPTED, UTF8_NAME] = [0x1, 0x800];
const [STORED, DEFLATED] = [0, 8];
/** Files that operating systems add without the user knowing. */
const SYSTEM_FILES = new Set(['thumbs.db', 'desktop.ini']);

export type ArchiveProblem = 'invalid_archive' | 'archive_too_large' | 'archive_too_many_files';
export type ArchiveFileProblem = 'unsupported_type' | 'file_too_large' | 'encrypted' | 'damaged';

/** The whole archive is refused. */
export class ArchiveError extends Error {
  readonly reason: ArchiveProblem;

  constructor(reason: ArchiveProblem) {
    super(reason);
    this.reason = reason;
  }
}

/** One file in the archive is refused. */
export class ArchiveFileError extends Error {
  readonly reason: ArchiveFileProblem;

  constructor(reason: ArchiveFileProblem) {
    super(reason);
    this.reason = reason;
  }
}

export interface Entry {
  path: string;
  flags: number;
  method: number;
  crc: number;
  packedSize: number;
  size: number;
  /** Where the entry starts in the file. */
  offset: number;
}

export interface ArchivePhoto {
  name: string;
  format: PhotoFormat;
  /** Unpacks the photo and verifies its checksum. */
  read: () => Promise<Uint8Array<ArrayBuffer>>;
}

export interface ArchiveLimits {
  maxFileBytes: number;
  /** For all files in the archive together, unpacked. */
  maxTotalBytes: number;
}

/** Finds the photos by reading only the start of each file. */
export async function openArchive(zip: Blob, limits: ArchiveLimits) {
  const entries = await listEntries(zip);
  // Unpacking stops at the declared size, so a false one cannot get past this.
  if (entries.reduce((sum, entry) => sum + entry.size, 0) > limits.maxTotalBytes) throw new ArchiveError('archive_too_large');
  const photos: ArchivePhoto[] = [];
  const rejected: { name: string; reason: ArchiveFileProblem }[] = [];
  for (const entry of entries) {
    if (entry.path.endsWith('/') || isSystemFile(entry.path)) continue;
    const name = cleanName(entry.path);
    try {
      const format = detectFormat(await unpack(zip, entry, SIGNATURE_BYTES));
      if (!format || format === 'zip') throw new ArchiveFileError('unsupported_type');
      if (entry.size > limits.maxFileBytes) throw new ArchiveFileError('file_too_large');
      photos.push({ name, format, read: () => readEntry(zip, entry) });
    } catch (error) {
      if (!(error instanceof ArchiveFileError)) throw error;
      rejected.push({ name, reason: error.reason });
    }
  }
  return { photos, rejected };
}

function isSystemFile(path: string): boolean {
  const parts = path.split(/[/\\]/);
  const name = parts.at(-1)!.toLowerCase();
  return parts.includes('__MACOSX') || name.startsWith('.') || SYSTEM_FILES.has(name);
}

const viewOf = async (blob: Blob) => new DataView(await blob.arrayBuffer());

/** Reads the list at the end of the archive. */
export async function listEntries(zip: Blob): Promise<Entry[]> {
  const tailStart = Math.max(0, zip.size - END_BYTES - MAX_COMMENT_BYTES);
  const tail = await viewOf(zip.slice(tailStart));
  let end = tail.byteLength - END_BYTES;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new ArchiveError('invalid_archive');
  const count = tail.getUint16(end + 10, true);
  const bytes = tail.getUint32(end + 12, true);
  if (count > MAX_ENTRIES || bytes > MAX_DIRECTORY_BYTES) throw new ArchiveError('archive_too_many_files');
  // The list ends where this record starts. Anything put before the archive moves all its positions.
  const start = tailStart + end - bytes;
  const moved = start - tail.getUint32(end + 16, true);
  if (start < 0 || moved < 0) throw new ArchiveError('invalid_archive');

  const list = await viewOf(zip.slice(start, start + bytes));
  const entries: Entry[] = [];
  try {
    for (let at = 0; at < bytes; ) {
      if (list.getUint32(at, true) !== 0x02014b50) throw new ArchiveError('invalid_archive');
      const nameBytes = list.getUint16(at + 28, true);
      const flags = list.getUint16(at + 8, true);
      entries.push({
        path: decodeName(new Uint8Array(list.buffer, at + 46, nameBytes), flags),
        flags,
        method: list.getUint16(at + 10, true),
        crc: list.getUint32(at + 16, true),
        packedSize: list.getUint32(at + 20, true),
        size: list.getUint32(at + 24, true),
        offset: list.getUint32(at + 42, true) + moved,
      });
      at += 46 + nameBytes + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
    }
  } catch (error) {
    if (error instanceof RangeError) throw new ArchiveError('invalid_archive');
    throw error;
  }
  if (entries.length !== count) throw new ArchiveError('invalid_archive');
  return entries;
}

function decodeName(bytes: Uint8Array, flags: number): string {
  // Many programs write UTF-8 without saying so. Otherwise the encoding is unknown, and only shown.
  try {
    return new TextDecoder('utf-8', { fatal: !(flags & UTF8_NAME) }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Unpacks a whole file and verifies its checksum. */
export async function readEntry(zip: Blob, entry: Entry): Promise<Uint8Array<ArrayBuffer>> {
  const content = await unpack(zip, entry, entry.size);
  if (content.length !== entry.size || crc32(content) !== entry.crc) throw new ArchiveFileError('damaged');
  return content;
}

/** The first bytes of a file. Never unpacks much more than asked for, whatever the archive claims. */
async function unpack(zip: Blob, entry: Entry, wanted: number): Promise<Uint8Array<ArrayBuffer>> {
  if (entry.flags & ENCRYPTED) throw new ArchiveFileError('encrypted');
  if (entry.method !== STORED && entry.method !== DEFLATED) throw new ArchiveFileError('damaged');
  const header = await viewOf(zip.slice(entry.offset, entry.offset + 30));
  if (header.byteLength < 30 || header.getUint32(0, true) !== 0x04034b50) throw new ArchiveFileError('damaged');
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const packed = zip.slice(start, start + entry.packedSize);
  const stream: ReadableStream<Uint8Array> =
    entry.method === STORED ? packed.stream() : packed.stream().pipeThrough(new DecompressionStream('deflate-raw'));

  const limit = Math.min(wanted, entry.size);
  const content = new Uint8Array(limit);
  const reader = stream.getReader();
  let length = 0;
  try {
    for (let part; !(part = await reader.read()).done; ) {
      const fits = part.value.subarray(0, limit - length);
      content.set(fits, length);
      length += fits.length;
      if (fits.length < part.value.length && wanted >= entry.size) throw new ArchiveFileError('damaged');
      if (length === limit && wanted < entry.size) break;
    }
  } catch (error) {
    // Browsers report damaged data with different kinds of errors.
    throw error instanceof ArchiveFileError ? error : new ArchiveFileError('damaged');
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return content.subarray(0, length);
}
