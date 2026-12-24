import { createHash, randomUUID } from 'node:crypto';
import { batchSchema, uploadSchema, UPLOAD_CONTENT_TYPE, type Upload } from '@batch-id/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../../src/db/client.ts';
import { startFakeSupabase } from '../support/fake-supabase.ts';
import { createMemoryStorage } from '../support/memory-storage.ts';
import { createTestApp, WEB_ORIGIN } from '../support/test-app.ts';
import { testDatabaseUrl } from './test-database.ts';

const useDatabase = createDatabase(testDatabaseUrl());
const sql = async (text: string, values: unknown[] = []) => (await useDatabase((db) => db.query(text, values))).rows;

let supabase: Awaited<ReturnType<typeof startFakeSupabase>>;
let storage: ReturnType<typeof createMemoryStorage>;
let app: ReturnType<typeof createTestApp>['app'];
let logs: () => string;
let user: Awaited<ReturnType<typeof signIn>>;
let batchId: string;

beforeAll(async () => {
  supabase = await startFakeSupabase();
});
afterAll(() => supabase.close());
beforeEach(async () => {
  storage = createMemoryStorage();
  ({ app, logs } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase, storage: storage.storage }));
  user = await signIn();
  batchId = await createBatch();
});

async function signIn() {
  const { id, email, password } = supabase.addUser();
  const agent = request.agent(app);
  await agent.post('/api/auth/sign-in').set('Origin', WEB_ORIGIN).send({ email, password });
  return { id, agent };
}

async function createBatch(requestKey = randomUUID(), owner = user) {
  const res = await owner.agent.post('/api/batches').set('Origin', WEB_ORIGIN).send({ requestKey });
  return batchSchema.parse(res.body.data).id;
}

/** Bytes that start like a JPEG and are otherwise unique. */
const jpeg = (size = 200) => {
  const content = Buffer.alloc(size, randomUUID());
  content.set([0xff, 0xd8, 0xff]);
  return content;
};
const zip = () => Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from(randomUUID())]);

interface SendOptions {
  key?: string;
  kind?: string;
  name?: string;
  sha256?: string;
  batch?: string;
  as?: typeof user;
}

function put(content: Buffer, { key = randomUUID(), kind = 'photo', name = 'me.jpg', sha256, batch = batchId, as = user }: SendOptions = {}) {
  return as.agent
    .put(`/api/batches/${batch}/uploads/${key}`)
    .set('Origin', WEB_ORIGIN)
    .set('Content-Type', UPLOAD_CONTENT_TYPE)
    .set('X-Upload-Kind', kind)
    .set('X-File-Name', encodeURIComponent(name))
    .set('X-Content-SHA256', sha256 ?? createHash('sha256').update(content).digest('hex'))
    .send(content);
}

async function send(content: Buffer, options?: SendOptions): Promise<Upload> {
  const res = await put(content, options);
  expect(res.status, res.text).toBe(200);
  return uploadSchema.parse(res.body.data);
}

const cancel = (key: string, as = user) =>
  as.agent.delete(`/api/batches/${batchId}/uploads/${key}`).set('Origin', WEB_ORIGIN);
const usage = async () => (await sql('SELECT used, reserved FROM app.usage_records WHERE user_id = $1', [user.id]))[0];

describe('batches', () => {
  it('returns the same batch for a repeated request, expiring after the plan period', async () => {
    const key = randomUUID();
    const ids = await Promise.all([1, 2, 3].map(() => createBatch(key)));
    expect(new Set(ids).size).toBe(1);
    const batch = batchSchema.parse((await user.agent.get(`/api/batches/${ids[0]}`)).body.data);
    expect(Date.parse(batch.expiresAt) - Date.parse(batch.createdAt)).toBe(24 * 60 * 60 * 1000);
    expect(batch.uploads).toEqual([]);
  });

  it('is invisible to other users', async () => {
    const other = await signIn();
    const key = randomUUID();
    await send(jpeg(), { key });
    expect((await other.agent.get(`/api/batches/${batchId}`)).status).toBe(404);
    expect((await put(jpeg(), { as: other })).status).toBe(404);
    expect((await cancel(key, other)).status).toBe(404);
    expect(storage.files.size).toBe(1);
  });
});

describe('photo uploads', () => {
  it('stores, records and charges a photo without exposing where it is kept', async () => {
    const photo = jpeg();
    const res = await put(photo, { name: 'C:\\Users\\me\\Zoë 😀.jpg' });
    expect(res.body.data).toMatchObject({ status: 'accepted', acceptedCount: 1, name: 'Zoë 😀.jpg' });
    const [[storageKey, stored]] = [...storage.files] as [[string, Buffer]];
    expect(stored.equals(photo)).toBe(true);
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
    const [object] = await sql(
      `SELECT o.format, o.delete_after, i.status FROM app.stored_objects o JOIN app.images i ON i.id = o.image_id
       WHERE o.storage_key = $1`, [storageKey]);
    expect(object).toEqual({ format: 'jpeg', delete_after: null, status: 'pending' });
    const batch = await user.agent.get(`/api/batches/${batchId}`);
    for (const output of [res.text, batch.text, logs()]) expect(output).not.toContain(storageKey);
    expect(logs()).not.toContain('Zo');
  });

  it.each([
    ['a program named .jpg', Buffer.from('MZ this is not a photo'), 'photo', 'unsupported_type'],
    ['an SVG', Buffer.from('<svg onload="alert(1)"/>'), 'photo', 'unsupported_type'],
    ['a tiny file', Buffer.from('x'), 'photo', 'unsupported_type'],
    ['a ZIP sent as a photo', zip(), 'photo', 'unsupported_type'],
    ['a photo sent as a ZIP', jpeg(), 'archive', 'invalid_archive'],
  ])('rejects %s by its content, stores nothing and charges nothing', async (_name, content, kind, rejection) => {
    expect(await send(content, { kind })).toMatchObject({ status: 'rejected', rejection, acceptedCount: 0 });
    expect(storage.files.size).toBe(0);
    expect((await usage()) ?? { used: 0, reserved: 0 }).toEqual({ used: 0, reserved: 0 });
    expect(await sql('SELECT 1 FROM app.stored_objects WHERE batch_id = $1 AND deleted_at IS NULL', [batchId])).toEqual([]);
  });

  it('rejects a file damaged on the way, then accepts the retry', async () => {
    const photo = jpeg();
    const key = randomUUID();
    expect((await send(photo, { key, sha256: '0'.repeat(64) })).rejection).toBe('checksum_mismatch');
    expect((await send(photo, { key })).status).toBe('accepted');
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
  });

  it('charges a repeated upload once', async () => {
    const photo = jpeg();
    const key = randomUUID();
    const results = await Promise.all([1, 2, 3, 4].map(() => put(photo, { key })));
    expect(results.every((res) => res.status === 200)).toBe(true);
    expect((await send(photo, { key })).status).toBe('accepted');
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
    expect(storage.files.size).toBe(1);
  });

  it('accepts the same photo once per batch, even when sent in parallel', async () => {
    const photo = jpeg();
    const results = await Promise.all([1, 2, 3, 4].map(() => send(photo)));
    expect(results.filter((r) => r.status === 'accepted')).toHaveLength(1);
    expect(results.filter((r) => r.rejection === 'duplicate')).toHaveLength(3);
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
    expect(storage.files.size).toBe(1);
  });

  it('never exceeds the batch limit when uploads run in parallel', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => send(jpeg())));
    expect(results.filter((r) => r.status === 'accepted')).toHaveLength(5);
    expect(results.filter((r) => r.rejection === 'batch_limit')).toHaveLength(7);
    expect(storage.files.size).toBe(5);
  });

  it('rejects a photo above the plan size before storing it', async () => {
    let stored = false;
    storage.hooks.afterPut = async () => void (stored = true);
    await sql(`INSERT INTO app.plans VALUES ('tiny', 'Tiny', 5, 5, 1000, 9000, 9000, 1, '{jpeg}', false) ON CONFLICT DO NOTHING`);
    await sql("UPDATE app.subscriptions SET plan_id = 'tiny' WHERE user_id = $1", [user.id]);
    expect((await send(jpeg(1001))).rejection).toBe('file_too_large');
    expect(stored).toBe(false);
  });

  it('limits the total size of a batch', async () => {
    await sql(
      `INSERT INTO app.uploads (batch_id, upload_key, user_id, kind, original_name, byte_size, status)
       VALUES ($1, gen_random_uuid(), $2, 'archive', 'x', 49999900, 'extracting')`, [batchId, user.id]);
    expect((await send(jpeg(101))).rejection).toBe('batch_too_large');
    expect((await send(jpeg(100))).status).toBe('accepted');
  });

  it('refuses expired batches', async () => {
    await sql("UPDATE app.upload_batches SET created_at = now() - interval '2 days', expires_at = now() WHERE id = $1", [batchId]);
    const res = await put(jpeg());
    expect([res.status, res.body.error.code]).toEqual([409, 'BATCH_CLOSED']);
  });

  it('can be retried after storage fails, without paying twice', async () => {
    const photo = jpeg();
    const key = randomUUID();
    storage.failing.put = true;
    const res = await put(photo, { key });
    expect([res.status, res.body.error.code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
    expect(await usage()).toEqual({ used: 0, reserved: 1 });
    storage.failing.put = false;
    expect((await send(photo, { key })).status).toBe('accepted');
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
  });

  it('leaves a file it could not delete to scheduled cleanup', async () => {
    storage.failing.delete = true;
    expect((await send(Buffer.from('not a photo'))).status).toBe('rejected');
    const [object] = await sql('SELECT deleted_at, delete_after IS NOT NULL AS scheduled FROM app.stored_objects WHERE batch_id = $1', [batchId]);
    expect(object).toEqual({ deleted_at: null, scheduled: true });
  });

  it('returns the quota of a cancelled upload and discards its file', async () => {
    const key = randomUUID();
    storage.hooks.afterPut = async () => {
      expect((await cancel(key)).body.data.rejection).toBe('cancelled');
    };
    expect((await send(jpeg(), { key })).rejection).toBe('cancelled');
    expect(await usage()).toEqual({ used: 0, reserved: 0 });
    expect(storage.files.size).toBe(0);
    expect((await user.agent.get(`/api/batches/${batchId}`)).body.data.uploads).toEqual([]);
  });

  it('keeps a photo that was accepted before the cancel arrived', async () => {
    const key = randomUUID();
    await send(jpeg(), { key });
    expect((await cancel(key)).body.data.status).toBe('accepted');
  });
});

describe('ZIP uploads', () => {
  it('queues a ZIP once for the image worker', async () => {
    const content = zip();
    const key = randomUUID();
    for (let i = 0; i < 2; i++) {
      expect(await send(content, { key, kind: 'archive', name: 'photos.zip' })).toMatchObject({ status: 'extracting' });
    }
    const jobs = await sql('SELECT kind, status, payload FROM app.processing_jobs WHERE batch_id = $1', [batchId]);
    expect(jobs).toEqual([{ kind: 'extract_archive', status: 'queued', payload: { uploadKey: key } }]);
  });

  it('refuses a ZIP above the platform limit by its declared size', async () => {
    const res = await user.agent
      .put(`/api/batches/${batchId}/uploads/${randomUUID()}`)
      .set({ Origin: WEB_ORIGIN, 'Content-Type': UPLOAD_CONTENT_TYPE, 'X-Upload-Kind': 'archive', 'X-File-Name': 'a.zip' })
      .set('Content-Length', '100000001');
    expect([res.status, res.body.error.code]).toEqual([413, 'PAYLOAD_TOO_LARGE']);
  });
});

describe('request checks', () => {
  it('requires a session, our own origin and valid headers', async () => {
    const path = `/api/batches/${batchId}/uploads/${randomUUID()}`;
    const headers = { 'Content-Type': UPLOAD_CONTENT_TYPE, 'X-Upload-Kind': 'photo', 'X-File-Name': 'a.jpg' };
    expect((await request(app).put(path).set({ ...headers, Origin: WEB_ORIGIN }).send(jpeg())).status).toBe(401);
    expect((await user.agent.put(path).set({ ...headers, Origin: 'https://evil.example' }).send(jpeg())).status).toBe(403);
    const missing = await user.agent.put(path).set({ ...headers, Origin: WEB_ORIGIN }).send(jpeg());
    expect(missing.body.error).toMatchObject({ code: 'VALIDATION_FAILED', issues: [{ path: 'x-content-sha256' }] });
    expect((await user.agent.put('/api/batches/1/uploads/2').set({ ...headers, Origin: WEB_ORIGIN })).status).toBe(400);
  });

  it('limits how often a user can upload', async () => {
    const keys: string[] = [];
    const uploadLimiter = { limit: async ({ key }: { key: string }) => ({ success: keys.push(key) > 1 }) };
    ({ app } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase, uploadLimiter }));
    const limited = await signIn();
    expect((await put(jpeg(), { as: limited })).body.error.code).toBe('RATE_LIMITED');
    expect(keys).toEqual([`user:${limited.id}`]);
  });
});
