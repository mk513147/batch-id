import { createHash, randomBytes } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { UPLOAD_CONTENT_TYPE, type FinishedPhoto } from '@batch-id/contracts';
import type { TestUser } from './session.ts';

export const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');

/** The header of a real JPEG or PNG of this size, then unique bytes. */
export function finishedFile(width: number, height: number, format: 'jpeg' | 'png' = 'jpeg', bytes = 200): Buffer {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 0xff, 0xda]);
  const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n\0\0\0\rIHDR', 'latin1'), Buffer.alloc(17)]);
  if (format === 'png') {
    png.writeUInt32BE(width, 16);
    png.writeUInt32BE(height, 20);
  }
  return Buffer.concat([format === 'jpeg' ? jpeg : png, randomBytes(bytes)]);
}

export const newFingerprint = () => randomBytes(32).toString('hex');

export interface SaveOptions {
  fingerprint?: string;
  content?: Buffer;
  sha256?: string;
  details?: Partial<Record<keyof FinishedPhoto, unknown>>;
}

/** Saves a photo as the web app does. The first shared size is 413 × 531 pixels. */
export function savePhoto(user: TestUser, batchId: string, presetId: string, options: SaveOptions = {}) {
  const content = options.content ?? finishedFile(413, 531);
  const details = {
    name: 'me.jpg',
    presetId,
    format: 'jpeg',
    crc32: crc32(content),
    size: { width: 2000, height: 3000 },
    crop: { centreX: 1000, centreY: 1400, height: 1000, angle: 2 },
    flags: [],
    ...options.details,
  };
  return user.agent
    .put(`/api/batches/${batchId}/photos/${options.fingerprint ?? newFingerprint()}`)
    .set('Content-Type', UPLOAD_CONTENT_TYPE)
    .set('X-Photo-Details', encodeURIComponent(JSON.stringify(details)))
    .set('X-Content-SHA256', options.sha256 ?? sha256(content))
    .send(content);
}

/** An open batch with the first shared size. */
export async function sizedBatch(user: TestUser): Promise<{ batchId: string; presetId: string }> {
  const batchId = await user.createBatch();
  const presetId = '00000000-0000-4000-8000-000000000001';
  await user.agent.put(`/api/batches/${batchId}/size`).send({ presetId });
  return { batchId, presetId };
}
