import { randomUUID } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { batchHistorySchema, batchSchema, presetsSchema } from '@batch-id/contracts';
import request from 'supertest';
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
let user: TestUser;
let other: TestUser;

beforeAll(async () => {
  supabase = await startFakeSupabase();
});
afterAll(() => supabase.close());
beforeEach(async () => {
  storage = createMemoryStorage();
  ({ app } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase, storage: storage.storage }));
  [user, other] = await Promise.all([signIn(app, supabase), signIn(app, supabase)]);
});

const get = async (batchId: string) => batchSchema.parse((await user.agent.get(`/api/batches/${batchId}`)).body.data);
const history = async (who = user, before?: string) =>
  batchHistorySchema.parse((await who.agent.get('/api/batches').query(before ? { before } : {})).body.data);
const expire = (batchId: string) =>
  sql("UPDATE app.upload_batches SET created_at = now() - interval '2 days', expires_at = now() - interval '1 second' WHERE id = $1", [batchId]);

/** A processed batch with final photos of the given names, as the image worker leaves it. */
async function finishedBatch(...names: string[]) {
  const batchId = await user.createBatch();
  for (const name of names) await user.addFile(batchId, { name });
  const [preset] = presetsSchema.parse((await user.agent.get('/api/presets')).body.data);
  await user.agent.post(`/api/batches/${batchId}/process`).send({ presetId: preset!.id });
  await sql('DELETE FROM app.processing_jobs WHERE batch_id = $1', [batchId]);
  await sql("UPDATE app.images SET status = 'ready' WHERE batch_id = $1", [batchId]);
  for (const { id } of (await get(batchId)).photos) {
    const key = `output/${randomUUID()}`;
    storage.files.set(key, Buffer.from(`final ${id}`));
    await sql(
      `INSERT INTO app.stored_objects (user_id, batch_id, image_id, kind, storage_key, byte_size, format, crc32)
       VALUES ($1, $2, $3, 'output', $4, $5, 'jpeg', $6)`,
      [user.id, batchId, id, key, `final ${id}`.length, crc32(`final ${id}`)],
    );
  }
  return batchId;
}

describe('batch history', () => {
  it('lists only the own batches that have photos, newest first', async () => {
    await user.createBatch();
    const first = await finishedBatch('a.jpg', 'b.jpg');
    const second = await user.createBatch();
    await user.addFile(second);
    const { batches, next } = await history();
    expect(batches.map((batch) => batch.id)).toEqual([second, first]);
    expect(batches[1]).toMatchObject({ status: 'submitted', photoCount: 2, finished: 2, processing: 0, presetName: '35 × 45 mm' });
    expect(next).toBeNull();
    expect((await history(other)).batches).toEqual([]);
    expect((await request(app).get('/api/batches')).status).toBe(401);
  });

  it('is read page by page without gaps', async () => {
    await history();
    await sql(
      `INSERT INTO app.upload_batches (user_id, request_key, created_at, expires_at, status, deleted_at, photo_count)
       SELECT $1, gen_random_uuid(), now() - make_interval(mins => n / 2), now() + interval '1 day', 'deleted', now(), 3
       FROM generate_series(1, 45) n`,
      [user.id],
    );
    const seen: string[] = [];
    let before: string | undefined;
    do {
      const page = await history(user, before);
      seen.push(...page.batches.map((batch) => batch.id));
      before = page.next ?? undefined;
    } while (before);
    expect(new Set(seen).size).toBe(45);
    // Another user's batch is not a valid starting point.
    expect((await history(other, seen[0])).batches).toEqual([]);
    expect((await user.agent.get('/api/batches').query({ before: 'x' })).status).toBe(400);
  });
});

describe('deleting a batch', () => {
  it('closes it at once and reports it as deleted only when that is confirmed', async () => {
    const batchId = await finishedBatch('a.jpg');
    const [photo] = (await get(batchId)).photos;
    storage.failing.delete = true;
    const res = await user.agent.delete(`/api/batches/${batchId}`);
    expect(batchSchema.parse(res.body.data)).toMatchObject({ status: 'deleting', deletedAt: null, photos: [], uploads: [] });
    for (const path of [`photos/${photo!.id}/output`, 'download']) {
      expect((await user.agent.get(`/api/batches/${batchId}/${path}`)).status).toBe(404);
    }
    expect((await user.addFile(batchId)).body.error.code).toBe('BATCH_CLOSED');
    expect((await user.agent.post(`/api/batches/${batchId}/export`).send({ format: 'jpeg', enlarge: false })).status).toBe(409);
    expect(await sql('SELECT detection, crop FROM app.images WHERE batch_id = $1', [batchId])).toEqual([{ detection: null, crop: null }]);
    expect((await sql('SELECT id FROM app.stored_objects WHERE batch_id = $1 AND delete_after IS NULL', [batchId])).length).toBe(0);
    expect((await user.agent.delete(`/api/batches/${batchId}`)).body.data.status).toBe('deleting');
  });

  it("does not touch another user's batch", async () => {
    const batchId = await finishedBatch('a.jpg');
    expect((await other.agent.delete(`/api/batches/${batchId}`)).body.error.code).toBe('NOT_FOUND');
    expect((await other.agent.get(`/api/batches/${batchId}/download`)).status).toBe(404);
    expect((await get(batchId)).status).toBe('submitted');
  });
});

describe('expiry', () => {
  it('makes files unavailable at that moment, before anything is cleaned up', async () => {
    const batchId = await finishedBatch('a.jpg');
    const [photo] = (await get(batchId)).photos;
    const links = [`/api/batches/${batchId}/photos/${photo!.id}/output`, `/api/batches/${batchId}/download`];
    for (const link of links) expect((await user.agent.get(link)).status).toBe(200);
    await expire(batchId);
    for (const link of links) expect((await user.agent.get(link)).status).toBe(404);
    expect(await get(batchId)).toMatchObject({ status: 'deleting', photos: [], uploads: [] });
    expect((await history()).batches[0]!.status).toBe('deleting');
  });
});

describe('downloading a batch', () => {
  it('sends all final photos in one private ZIP file', async () => {
    const batchId = await finishedBatch('Zoë.png', 'zoë.jpg');
    const res = await user.agent.get(`/api/batches/${batchId}/download`).buffer().parse((stream, done) => {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk)).on('end', () => done(null, Buffer.concat(chunks)));
    });
    expect(res.headers).toMatchObject({ 'content-type': 'application/zip', 'cache-control': 'no-store' });
    expect(res.headers['content-disposition']).toBe('attachment; filename=photos.zip');
    const content = res.body as Buffer;
    expect(content.length).toBe(Number(res.headers['content-length']));
    for (const text of ['Zoë.jpg', 'zoë (2).jpg']) expect(content.includes(text)).toBe(true);
    for (const { id } of (await get(batchId)).photos) expect(content.includes(`final ${id}`)).toBe(true);
  });

  it('needs a session and at least one final photo', async () => {
    const batchId = await user.createBatch();
    expect((await request(app).get(`/api/batches/${batchId}/download`)).status).toBe(401);
    expect((await user.agent.get(`/api/batches/${batchId}/download`)).status).toBe(404);
  });

  it('breaks off instead of sending an incomplete file', async () => {
    const batchId = await finishedBatch('a.jpg', 'b.jpg');
    storage.files.delete([...storage.files.keys()].filter((key) => key.startsWith('output/')).at(-1)!);
    await expect(user.agent.get(`/api/batches/${batchId}/download`)).rejects.toThrow();
  });
});
