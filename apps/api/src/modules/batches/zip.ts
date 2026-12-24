import { MAX_DOWNLOAD_BYTES } from '@batch-id/contracts';

/**
 * Writes ZIP files without compression, because photos are compressed already. Every size is known in
 * advance, so photos stream straight from storage. Format: PKWARE APPNOTE 6.3, without ZIP64.
 */
export interface ZipFile {
  name: string;
  bytes: number;
  crc32: number;
}

const VERSION = 20;
const UTF8_NAMES = 0x0800;
const CENTRAL_BYTES = 46;
const END_BYTES = 22;

/** Two 16-bit numbers, time then date. ZIP files have no time zone, so UTC is used. */
function dosTime(date: Date): number {
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  return time + day * 0x10000;
}

/** The fields that a file's two headers have in common. */
function sharedFields(file: ZipFile, name: Buffer, modified: number): Buffer {
  const fields = Buffer.alloc(26);
  fields.writeUInt16LE(VERSION, 0);
  fields.writeUInt16LE(UTF8_NAMES, 2);
  // Bytes 4 and 5 stay 0: stored without compression.
  fields.writeUInt32LE(modified, 6);
  fields.writeUInt32LE(file.crc32, 10);
  fields.writeUInt32LE(file.bytes, 14);
  fields.writeUInt32LE(file.bytes, 18);
  fields.writeUInt16LE(name.length, 22);
  return fields;
}

export interface ZipPlan {
  size: number;
  /** What to write before each file. */
  headers: Buffer[];
  /** What to write after the last file. */
  directory: Buffer;
}

export function planZip(files: readonly ZipFile[], modified: Date): ZipPlan {
  const time = dosTime(modified);
  const headers: Buffer[] = [];
  const entries: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const shared = sharedFields(file, name, time);
    const header = Buffer.concat([Buffer.from('PK\x03\x04'), shared, name]);
    const entry = Buffer.alloc(CENTRAL_BYTES);
    entry.write('PK\x01\x02');
    entry.writeUInt16LE(VERSION, 4);
    shared.copy(entry, 6);
    // Past 4 GB the file is refused, so the value does not matter as long as it can be written.
    entry.writeUInt32LE(Math.min(offset, MAX_DOWNLOAD_BYTES), 42);
    headers.push(header);
    entries.push(entry, name);
    offset += header.length + file.bytes;
  }
  const end = Buffer.alloc(END_BYTES);
  const directoryBytes = entries.reduce((sum, part) => sum + part.length, 0);
  end.write('PK\x05\x06');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directoryBytes, 12);
  end.writeUInt32LE(Math.min(offset, MAX_DOWNLOAD_BYTES), 16);
  return { size: offset + directoryBytes + END_BYTES, headers, directory: Buffer.concat([...entries, end]) };
}

/** Writes the planned file. A failure breaks the stream off, so the download fails instead of being incomplete. */
export async function writeZip(
  out: WritableStream<Uint8Array>,
  { headers, directory }: ZipPlan,
  openFile: (index: number) => Promise<ReadableStream<Uint8Array>>,
): Promise<void> {
  const write = async (chunk: Uint8Array) => {
    const writer = out.getWriter();
    try {
      await writer.write(chunk);
    } finally {
      writer.releaseLock();
    }
  };
  try {
    for (const [index, header] of headers.entries()) {
      await write(header);
      await (await openFile(index)).pipeTo(out, { preventClose: true });
    }
    await write(directory);
    await out.close();
  } catch (error) {
    await out.abort(error).catch(() => undefined);
    throw error;
  }
}
