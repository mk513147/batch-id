import { createHash } from 'node:crypto';
import { ChecksumMismatchError, type ObjectStorage } from '../../src/storage/object-storage.ts';

/** In-memory storage that behaves like R2, with switches for failures. */
export function createMemoryStorage() {
  const files = new Map<string, Buffer>();
  const failing = { put: false, delete: false };
  /** Runs after a file is stored and before the API continues. */
  const hooks: { afterPut?: () => Promise<void> } = {};
  const storage: ObjectStorage = {
    async put(key, body, { sha256 }) {
      const content = Buffer.from(await new Response(body).arrayBuffer());
      if (failing.put) throw new Error('storage unavailable');
      if (sha256 && createHash('sha256').update(content).digest('hex') !== sha256) throw new ChecksumMismatchError(null);
      files.set(key, content);
      await hooks.afterPut?.();
    },
    readStart: async (key, length) => files.get(key)!.subarray(0, length),
    async get(key) {
      const content = files.get(key);
      return content ? { body: new Blob([new Uint8Array(content)]).stream(), size: content.length } : null;
    },
    async delete(keys) {
      if (failing.delete) throw new Error('storage unavailable');
      for (const key of keys) files.delete(key);
    },
  };
  return { storage, files, failing, hooks };
}
