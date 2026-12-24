import { randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { batchSchema, photoSchema, presetSchema, presetsSchema, type Batch, type Photo } from '@batch-id/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeSupabase } from '../support/fake-supabase.ts';
import { createMemoryStorage } from '../support/memory-storage.ts';
import { signIn, type TestUser } from '../support/session.ts';
import { createTestApp } from '../support/test-app.ts';
import { createTestDatabase } from './test-database.ts';

const useDatabase = createTestDatabase();
const sql = async (text: string, values: unknown[] = []) => (await useDatabase((db) => db.query(text, values))).rows;

let supabase: Awaited<ReturnType<typeof startFakeSupabase>>;
let storage: ReturnType<typeof createMemoryStorage>;
let app: ReturnType<typeof createTestApp>['app'];
let logs: () => string;
let user: TestUser;
let batchId: string;
let photos: Photo[];

beforeAll(async () => {
  supabase = await startFakeSupabase();
});
afterAll(() => supabase.close());

/** A batch with two photos, as the image worker leaves it: 1000 × 1000 pixels with one face each. */
beforeEach(async () => {
  storage = createMemoryStorage();
  ({ app, logs } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase, storage: storage.storage }));
  user = await signIn(app, supabase);
  batchId = await user.createBatch();
  await user.addFile(batchId, { name: 'Zoë.one.jpg' });
  await user.addFile(batchId, { name: 'two.jpg' });
  const [preset] = presetsSchema.parse((await user.agent.get('/api/presets')).body.data);
  await user.agent.post(`/api/batches/${batchId}/process`).send({ presetId: preset!.id });
  await finishAnalysis();
  ({ photos } = await getBatch());
});

const AUTO_CROP = { centreX: 500, centreY: 500, width: 466.67, height: 600, angle: 2 };
async function finishAnalysis() {
  await sql("DELETE FROM app.processing_jobs WHERE batch_id = $1 AND kind = 'analyse'", [batchId]);
  await sql(
    `UPDATE app.images SET status = 'needs_review', width_px = 1000, height_px = 1000, quality_flags = '{turned_away}',
       crop = $2, auto_crop = $2, detection = '{"faces": 1, "leftEye": [470, 450], "rightEye": [530, 450], "chin": [500, 550]}'
     WHERE batch_id = $1`,
    [batchId, AUTO_CROP],
  );
}

const getBatch = async (): Promise<Batch> => batchSchema.parse((await user.agent.get(`/api/batches/${batchId}`)).body.data);
const path = (photo: Photo, action: string) => `/api/batches/${batchId}/photos/${photo.id}/${action}`;
const exportAs = (format = 'jpeg', enlarge = false) =>
  user.agent.post(`/api/batches/${batchId}/export`).send({ format, enlarge });
const jobs = async (kind: string) =>
  sql('SELECT image_id, payload FROM app.processing_jobs WHERE batch_id = $1 AND kind = $2', [batchId, kind]);

/** Stores a file the way the image worker does. */
async function storeFile(photo: Photo, kind: 'preview' | 'output', content: string) {
  const key = `${kind}/${randomUUID()}`;
  storage.files.set(key, Buffer.from(content));
  await sql(
    `INSERT INTO app.stored_objects (user_id, batch_id, image_id, kind, storage_key, byte_size, format, crc32)
     VALUES ($1, $2, $3, $4, $5, $6, 'jpeg', $7)`,
    [user.id, batchId, photo.id, kind, key, content.length, crc32(content)],
  );
  if (kind === 'output') await sql("DELETE FROM app.processing_jobs WHERE image_id = $1 AND kind = 'render'", [photo.id]);
}

describe('editing a crop', () => {
  const crop = { centreX: 480, centreY: 520, height: 700, angle: -3 };

  it('saves the crop in the shape of the photo size and marks the photo as checked', async () => {
    const res = await user.agent.put(path(photos[0]!, 'crop')).send({ crop });
    const photo = photoSchema.parse(res.body.data);
    expect(photo).toMatchObject({ status: 'ready', edited: true, crop: { ...crop, width: expect.closeTo((700 * 413) / 531, 1) } });
    expect((await getBatch()).photos[1]).toMatchObject({ status: 'needs_review', edited: false });
  });

  it('keeps the crop inside the photo and reports too few pixels', async () => {
    const send = async (change: object) =>
      photoSchema.parse((await user.agent.put(path(photos[0]!, 'crop')).send({ crop: { ...crop, angle: 0, ...change } })).body.data);
    expect((await send({ centreX: 0, height: 90_000 })).crop!.height).toBe(1000);
    expect((await send({ height: 531 })).flags).not.toContain('low_resolution');
    expect((await send({ height: 530 })).flags).toContain('low_resolution');
  });

  it('refuses invalid crops', async () => {
    for (const bad of [{ height: 0 }, { angle: 400 }, { centreX: null }, { centreY: 'NaN' }]) {
      expect((await user.agent.put(path(photos[0]!, 'crop')).send({ crop: { ...crop, ...bad } })).status).toBe(400);
    }
  });

  it('returns to the automatic crop', async () => {
    await user.agent.put(path(photos[0]!, 'crop')).send({ crop });
    const res = await user.agent.delete(path(photos[0]!, 'crop'));
    expect(res.body.data).toMatchObject({ crop: AUTO_CROP, edited: false, status: 'needs_review' });
  });

  it('looks for the face again inside the chosen area, once', async () => {
    const res = await user.agent.post(path(photos[0]!, 'align')).send({ crop });
    expect(res.body.data.status).toBe('processing');
    expect((await user.agent.post(path(photos[0]!, 'align')).send({ crop })).body.error.code).toBe('BATCH_NOT_READY');
    expect(await jobs('analyse')).toEqual([{ image_id: photos[0]!.id, payload: { area: expect.objectContaining(crop) } }]);
  });

  it('skips a photo and brings it back', async () => {
    const skip = async (skipped: boolean) =>
      (await user.agent.put(path(photos[0]!, 'skipped')).send({ skipped })).body.data.status;
    expect(await skip(true)).toBe('skipped');
    expect((await user.agent.put(path(photos[0]!, 'crop')).send({ crop })).status).toBe(409);
    expect(await skip(false)).toBe('needs_review');
  });

  it('applies one crop to every other photo with a face', async () => {
    await user.agent.put(path(photos[0]!, 'crop')).send({ crop });
    const res = await user.agent.post(path(photos[0]!, 'apply-to-all'));
    const [first, second] = batchSchema.parse(res.body.data).photos;
    // Both faces are in the same place, so the crops are equal. The second still needs a look.
    expect(second!.crop).toEqual(first!.crop);
    expect(second!.status).toBe('needs_review');
    await sql(`UPDATE app.images SET detection = '{"faces": 0}' WHERE id = $1`, [photos[0]!.id]);
    expect((await user.agent.post(path(photos[0]!, 'apply-to-all'))).body.error.code).toBe('BATCH_NOT_READY');
  });

  it("does not reach other users' photos or expired batches", async () => {
    const other = await signIn(app, supabase);
    const attempts = (agent: TestUser['agent']) => [
      agent.put(path(photos[0]!, 'crop')).send({ crop }),
      agent.delete(path(photos[0]!, 'crop')),
      agent.post(path(photos[0]!, 'align')).send({ crop }),
      agent.put(path(photos[0]!, 'skipped')).send({ skipped: true }),
      agent.post(path(photos[0]!, 'apply-to-all')),
      agent.get(path(photos[0]!, 'preview')),
      agent.get(path(photos[0]!, 'output')),
      agent.post(`/api/batches/${batchId}/export`).send({ format: 'jpeg', enlarge: true }),
    ];
    await storeFile(photos[0]!, 'preview', 'preview');
    await storeFile(photos[0]!, 'output', 'output');
    for (const attempt of attempts(other.agent)) expect((await attempt).status).toBe(404);
    expect((await getBatch()).photos).toMatchObject([{ status: 'needs_review' }, { status: 'needs_review' }]);
    // Another batch of the same user is no way in either.
    const own = await user.createBatch();
    expect((await user.agent.get(`/api/batches/${own}/photos/${photos[0]!.id}/preview`)).status).toBe(404);

    await sql("UPDATE app.upload_batches SET created_at = now() - interval '2 days', expires_at = now() WHERE id = $1", [batchId]);
    for (const attempt of attempts(user.agent)) expect([404, 409]).toContain((await attempt).status);
  });
});

describe('photo files', () => {
  it('sends the preview and the final photo to their owner only', async () => {
    await storeFile(photos[0]!, 'preview', 'small');
    await storeFile(photos[0]!, 'output', 'final');
    const preview = await user.agent.get(path(photos[0]!, 'preview'));
    expect([preview.status, preview.type, preview.body.toString()]).toEqual([200, 'image/jpeg', 'small']);
    expect(preview.headers).toMatchObject({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-length': '5' });
    const output = await user.agent.get(path(photos[0]!, 'output'));
    expect(output.body.toString()).toBe('final');
    expect(output.headers['content-disposition']).toContain("filename*=UTF-8''Zo%C3%AB.one.jpg");
    expect((await user.agent.get(path(photos[1]!, 'output'))).status).toBe(404);
    expect((await user.agent.get(path(photos[0]!, 'original'))).status).toBe(400);
    expect(logs()).not.toMatch(/preview\/[0-9a-f]{8}|Zo/);
  });

  it('reports a file that storage no longer has', async () => {
    await storeFile(photos[0]!, 'preview', 'small');
    storage.files.clear();
    expect((await user.agent.get(path(photos[0]!, 'preview'))).status).toBe(404);
  });
});

describe('final photos', () => {
  it('queues each photo once and leaves skipped ones out', async () => {
    await user.agent.put(path(photos[1]!, 'skipped')).send({ skipped: true });
    await Promise.all([exportAs(), exportAs()]);
    expect(await jobs('render')).toEqual([{ image_id: photos[0]!.id, payload: { format: 'jpeg' } }]);
    expect((await getBatch()).photos.map((photo) => photo.output?.status)).toEqual(['rendering', undefined]);
  });

  it('refuses formats outside the plan', async () => {
    expect((await exportAs('png')).body.error.code).toBe('PLAN_NOT_AVAILABLE');
    expect((await exportAs('gif')).status).toBe(400);
  });

  it('enlarges photos with too few pixels only when asked', async () => {
    const small = { centreX: 500, centreY: 500, height: 200, angle: 0 };
    for (const photo of photos) await user.agent.put(path(photo, 'crop')).send({ crop: small });
    expect((await exportAs()).body.error.code).toBe('BATCH_NOT_READY');
    expect((await exportAs('jpeg', true)).status).toBe(200);
    expect(await jobs('render')).toHaveLength(2);
  });

  it('removes a final photo as soon as its crop changes', async () => {
    await exportAs();
    await storeFile(photos[0]!, 'output', 'final');
    expect((await getBatch()).photos[0]!.output).toEqual({ status: 'ready', format: 'jpeg', bytes: 5 });
    await user.agent.delete(path(photos[0]!, 'crop'));
    expect((await getBatch()).photos[0]!.output).toBeNull();
    expect((await user.agent.get(path(photos[0]!, 'output'))).status).toBe(404);
  });

  it('reports photos that could not be made, and tries them again', async () => {
    await exportAs();
    await sql("UPDATE app.processing_jobs SET status = 'failed' WHERE batch_id = $1", [batchId]);
    expect((await getBatch()).photos[0]!.output!.status).toBe('failed');
    await exportAs();
    expect((await getBatch()).photos[0]!.output!.status).toBe('rendering');
  });
});

describe('photo sizes', () => {
  const custom = { name: ' Student ID ', width: 300, height: 400, dpi: 200, eyeLine: 0.45, headHeight: 0.6 };
  const change = (presetId: string) => user.agent.put(`/api/batches/${batchId}/size`).send({ presetId });

  it('adds a custom size, uses it for the batch and removes it from the list', async () => {
    const preset = presetSchema.parse((await user.agent.post('/api/presets').send(custom)).body.data);
    expect(preset).toMatchObject({ ...custom, name: 'Student ID', own: true });
    const batch = batchSchema.parse((await change(preset.id)).body.data);
    expect(batch.preset).toEqual(preset);
    expect(batch.photos.map(({ status, crop }) => [status, crop])).toEqual([['processing', null], ['processing', null]]);
    expect(await jobs('analyse')).toHaveLength(2);

    const left = presetsSchema.parse((await user.agent.delete(`/api/presets/${preset.id}`)).body.data);
    expect(left.some((item) => item.id === preset.id)).toBe(false);
    expect((await getBatch()).preset).toEqual(preset);
  });

  it('does not repeat work for the same size, or interrupt work in progress', async () => {
    const { preset } = await getBatch();
    expect((await change(preset!.id)).status).toBe(200);
    expect(await jobs('analyse')).toHaveLength(0);
    const presets = presetsSchema.parse((await user.agent.get('/api/presets')).body.data);
    await change(presets[1]!.id);
    expect((await change(presets[2]!.id)).body.error.code).toBe('BATCH_NOT_READY');
  });

  it("limits own sizes and protects shared and other users' sizes", async () => {
    const other = await signIn(app, supabase);
    const preset = presetSchema.parse((await other.agent.post('/api/presets').send(custom)).body.data);
    expect((await user.agent.delete(`/api/presets/${preset.id}`)).status).toBe(404);
    expect((await change(preset.id)).status).toBe(400);
    const [shared] = presetsSchema.parse((await user.agent.get('/api/presets')).body.data);
    expect((await user.agent.delete(`/api/presets/${shared!.id}`)).status).toBe(404);
    for (let i = 0; i < 20; i++) await user.agent.post('/api/presets').send(custom);
    expect((await user.agent.post('/api/presets').send(custom)).body.error.code).toBe('TOO_MANY_PRESETS');
  });
});
