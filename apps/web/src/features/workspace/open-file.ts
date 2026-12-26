import { cleanName, detectFormat, SIGNATURE_BYTES, type Plan } from '@batch-id/contracts';
import { PhotoError, readPhotoHeader } from '../../processing/photo-file.ts';
import { ArchiveError, ArchiveFileError, openArchive, type ArchiveFileProblem, type ArchiveProblem } from '../../processing/zip.ts';

export type FileProblem =
  | ArchiveProblem
  | ArchiveFileProblem
  | 'too_many_pixels'
  /** The browser could not read it. */
  | 'gone'
  | 'duplicate'
  | 'no_photos'
  | 'batch_limit'
  | 'period_limit';

/** The chosen file cannot be used. */
export class FileError extends Error {
  readonly reason: FileProblem;

  constructor(reason: FileProblem) {
    super(reason);
    this.reason = reason;
  }
}

export interface OpenedPhoto {
  name: string;
  /** SHA-256 of the file in hex. The same photo is recognised by it, whatever its name. */
  fingerprint: string;
  /** Reads the original again when it is needed, so a batch does not have to fit in memory. */
  read: () => Promise<Blob>;
}

export interface OpenedFile {
  kind: 'photo' | 'archive';
  photos: OpenedPhoto[];
  /** Files inside a ZIP that cannot be used. */
  rejected: { name: string; reason: FileProblem }[];
}

export type FileLimits = Pick<Plan, 'maxFileBytes' | 'maxUnzippedBytes'>;

export async function sha256(content: BufferSource): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', content);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Checks a photo and calculates its fingerprint. */
async function check(name: string, content: Uint8Array<ArrayBuffer>, read: OpenedPhoto['read']): Promise<OpenedPhoto> {
  try {
    readPhotoHeader(content);
  } catch (error) {
    if (error instanceof PhotoError) throw new FileError(error.reason === 'too_many_pixels' ? 'too_many_pixels' : 'damaged');
    throw error;
  }
  return { name, fingerprint: await sha256(content), read };
}

/** Finds the photos in a file from this device, which is a photo or a ZIP. Throws a FileError. */
export async function openFile(file: File, limits: FileLimits): Promise<OpenedFile> {
  try {
    const format = detectFormat(new Uint8Array(await file.slice(0, SIGNATURE_BYTES).arrayBuffer()));
    if (format === 'zip') return await openZip(file, limits);
    if (!format) throw new FileError(/\.zip$/i.test(file.name) ? 'invalid_archive' : 'unsupported_type');
    if (file.size > limits.maxFileBytes) throw new FileError('file_too_large');
    const content = new Uint8Array<ArrayBuffer>(await file.arrayBuffer());
    return { kind: 'photo', photos: [await check(cleanName(file.name), content, async () => file)], rejected: [] };
  } catch (error) {
    if (error instanceof FileError) throw error;
    if (error instanceof ArchiveError) throw new FileError(error.reason);
    // The browser could not read the file, for example because it was moved.
    throw new FileError('gone');
  }
}

async function openZip(file: File, { maxFileBytes, maxUnzippedBytes }: FileLimits): Promise<OpenedFile> {
  const archive = await openArchive(file, { maxFileBytes, maxTotalBytes: maxUnzippedBytes });
  const photos: OpenedPhoto[] = [];
  const rejected: OpenedFile['rejected'] = [...archive.rejected];
  for (const { name, read } of archive.photos) {
    try {
      photos.push(await check(name, await read(), async () => new Blob([await read()])));
    } catch (error) {
      if (!(error instanceof FileError) && !(error instanceof ArchiveFileError)) throw error;
      rejected.push({ name, reason: error.reason });
    }
  }
  return { kind: 'archive', photos, rejected };
}
