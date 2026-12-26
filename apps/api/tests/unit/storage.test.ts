import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { ChecksumMismatchError, type ObjectStorage } from '../../src/storage/object-storage.ts';
import { createR2Storage, type R2Bucket } from '../../src/storage/r2-storage.ts';

describe('R2 storage, against the local R2 simulator', () => {
  let platform: Awaited<ReturnType<typeof getPlatformProxy<{ PHOTOS: R2Bucket }>>>;
  let storage: ObjectStorage;
  beforeAll(async () => {
    platform = await getPlatformProxy({ configPath: join(import.meta.dirname, '../support/r2.wrangler.jsonc'), persist: false });
    storage = createR2Storage(platform.env.PHOTOS);
  }, 30_000);
  afterAll(() => platform?.dispose());

  const content = Buffer.from('a private photo');
  const sha256 = createHash('sha256').update(content).digest('hex');
  // The simulator's test connection takes only buffers. Real streaming is checked with `npm run dev:api`.
  const body = () => new Uint8Array(content).buffer as unknown as ReadableStream;

  it('stores, reads and deletes a file', async () => {
    await storage.put('k', body(), { sha256 });
    expect(Buffer.from(await storage.readStart('k', 9)).toString()).toBe('a private');
    expect(Buffer.from(await storage.readStart('k', 100))).toEqual(content);
    await storage.delete(['k']);
    await storage.delete(['k']);
    await expect(storage.readStart('k', 9)).rejects.toThrow('missing');
  });

  it('does not store a file that fails its checksum', async () => {
    await expect(storage.put('bad', body(), { sha256: '0'.repeat(64) })).rejects.toBeInstanceOf(ChecksumMismatchError);
    await expect(storage.readStart('bad', 1)).rejects.toThrow('missing');
  });
});
