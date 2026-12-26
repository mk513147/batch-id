import { ChecksumMismatchError, type ObjectStorage } from './object-storage.ts';

/** The parts of a Cloudflare R2 bucket binding used here. */
export interface R2Bucket {
  put(key: string, value: ReadableStream | ArrayBuffer, options?: { sha256?: string }): Promise<unknown>;
  get(
    key: string,
    options?: { range?: { offset: number; length: number } },
  ): Promise<{ body: ReadableStream<Uint8Array>; size: number; arrayBuffer(): Promise<ArrayBuffer> } | null>;
  delete(keys: string[]): Promise<void>;
}

/** R2 reports errors as text ending in a numeric code. This one means the checksum did not match. */
const CHECKSUM_MISMATCH = '(10037)';

export function createR2Storage(bucket: R2Bucket): ObjectStorage {
  return {
    async put(key, body, { sha256 }) {
      try {
        await bucket.put(key, body, sha256 ? { sha256 } : {});
      } catch (error) {
        if (error instanceof Error && error.message.includes(CHECKSUM_MISMATCH)) throw new ChecksumMismatchError(error);
        throw error;
      }
    },
    async readStart(key, length) {
      const object = await bucket.get(key, { range: { offset: 0, length } });
      if (!object) throw new Error('stored file is missing');
      return new Uint8Array(await object.arrayBuffer());
    },
    get: (key) => bucket.get(key),
    delete: (keys) => bucket.delete(keys),
  };
}
