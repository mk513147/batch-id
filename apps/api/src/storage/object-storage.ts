/** Private file storage. Keys are random, internal and never sent to clients. */
export interface ObjectStorage {
  /** Streams a file of known length. Throws ChecksumMismatchError if it does not match `sha256` (hex). */
  put(key: string, body: ReadableStream, options: { sha256?: string | undefined }): Promise<void>;
  /** Reads the first `length` bytes, or fewer if the file is shorter. */
  readStart(key: string, length: number): Promise<Uint8Array>;
  /** Opens a file for sending, or returns null if it is gone. */
  get(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
  /** Resolves only once storage confirms that up to 1,000 files are gone. Deleting a missing file succeeds. */
  delete(keys: string[]): Promise<void>;
}

export class ChecksumMismatchError extends Error {
  constructor(cause: unknown) {
    super('stored file does not match its checksum', { cause });
    this.name = 'ChecksumMismatchError';
  }
}
