import { randomUUID } from 'node:crypto';
import { batchSchema, photoFlagSchema, photoSchema, type Photo } from '@batch-id/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeSupabase } from '../support/fake-supabase.ts';
import { finishedFile, newFingerprint, savePhoto, sizedBatch, type SaveOptions } from '../support/finished-photo.ts';
import { createMemoryStorage } from '../support/memory-storage.ts';
import { signIn, type TestUser } from '../support/session.ts';
import { createTestApp, WEB_ORIGIN } from '../support/test-app.ts';
import { createTestDatabase } from './test-database.ts';

const useDatabase = createTestDatabase();
const sql = async (text: string, values: unknown[] = []) => (await useDatabase((db) => db.query(text, values))).rows;
const SQUARE = '00000000-0000-4000-8000-000000000002';

let supabase: Awaited<ReturnType<typeof startFakeSupabase>>;
let storage: ReturnType<typeof createMemoryStorage>;
let app: ReturnType<typeof createTestApp>['app'];
let logs: () => string;
let user: TestUser;
let batchId: string;
let presetId: string;

beforeAll(async () => {
  supabase = await startFakeSupabase();
});
afterAll(() => supabase.close());
beforeEach(async () => {
  storage = createMemoryStorage();
  ({ app, logs } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase, storage: storage.storage }));
  user = await signIn(app, supabase);
  ({ batchId, presetId } = await sizedBatch(user));
});

const put = (options?: SaveOptions) => savePhoto(user, batchId, presetId, options);
async function save(options?: SaveOptions): Promise<Photo> {
  const res = await put(options);
  expect(res.status, res.text).toBe(200);
  return photoSchema.parse(res.body.data);
}
const WHITE = { colour: '#ffffff', improved: false };
const refusal = async (options?: SaveOptions) => {
  const res = await put(options);
  return [res.status, res.body.error?.code];
};
const getBatch = async () => batchSchema.parse((await user.agent.get(`/api/batches/${batchId}`)).body.data);
const usage = async () =>
  (await sql('SELECT used, reserved FROM app.usage_records WHERE user_id = $1', [user.id]))[0] ?? { used: 0, reserved: 0 };
const setPlan = async (maxBytes: number, perMonth = 5) => {
  const id = `t${randomUUID().replaceAll('-', '')}`;
  await sql(`INSERT INTO app.plans VALUES ($1, 'Test', 5, $3, 100, $2, 100, 1, '{jpeg,png}', false)`, [id, maxBytes, perMonth]);
  await sql('UPDATE app.subscriptions SET plan_id = $2 WHERE user_id = $1', [user.id, id]);
};
/** Nothing is stored, charged or left waiting. */
async function expectNoTrace() {
  expect(await usage()).toEqual({ used: 0, reserved: 0 });
  expect((await getBatch()).photos).toEqual([]);
  expect(await sql("SELECT 1 FROM app.stored_objects WHERE batch_id = $1 AND (delete_after IS NULL OR delete_after > now())", [batchId])).toEqual([]);
}

describe('saving a finished photo', () => {
  it('stores, records and charges it, without exposing where it is kept', async () => {
    const content = finishedFile(413, 531);
    const fingerprint = newFingerprint();
    const photo = await save({ content, fingerprint, details: { name: 'C:\\me\\Zoë 😀.png', flags: ['blurry', 'blurry'] } });
    expect(photo).toMatchObject({
      fingerprint,
      name: 'Zoë 😀.png',
      status: 'ready',
      flags: ['blurry'],
      size: { width: 2000, height: 3000 },
      crop: { centreX: 1000, centreY: 1400, height: 1000, angle: 2 },
      output: { format: 'jpeg', bytes: content.length },
    });
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
    const file = await user.agent.get(`/api/batches/${batchId}/photos/${photo.id}/output`);
    expect((file.body as Buffer).equals(content)).toBe(true);
    expect(file.headers).toMatchObject({ 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    expect(file.headers['content-disposition']).toContain("filename*=UTF-8''Zo%C3%AB");
    expect((await user.agent.get(`/api/batches/${batchId}/download`)).status).toBe(200);
    const [storageKey] = [...storage.files.keys()];
    expect(JSON.stringify(await getBatch()) + logs()).not.toContain(storageKey);
    expect(logs()).not.toContain('Zo');
  });

  it('counts for the next free account in the same browser', async () => {
    await save();
    // As if 49 of the 50 free photos had been saved.
    await sql('UPDATE app.quota_reservations SET requested = 49, consumed = 49 WHERE user_id = $1', [user.id]);
    const next = await signIn(app, supabase, user.agent);
    const batch = await sizedBatch(next);
    const saveNext = () => savePhoto(next, batch.batchId, batch.presetId);
    const usageOfNext = async () => (await next.agent.get('/api/account')).body.data.usage;
    expect(await usageOfNext()).toMatchObject({ used: 0, usedByOthers: 49 });
    expect((await saveNext()).status).toBe(200);
    expect((await saveNext()).body.error.code).toBe('MONTH_LIMIT');
    expect(await usageOfNext()).toMatchObject({ used: 1, reserved: 0, usedByOthers: 49 });
  });

  it('replaces the earlier version of a photo for free', async () => {
    const fingerprint = newFingerprint();
    const first = await save({ fingerprint });
    const again = await save({ fingerprint, details: { crop: { centreX: 900, centreY: 1400, height: 900, angle: 0 } } });
    expect(again.id).toBe(first.id);
    expect(again.crop!.height).toBe(900);
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
    expect((await getBatch()).photos).toHaveLength(1);
    expect(await sql('SELECT 1 FROM app.stored_objects WHERE batch_id = $1 AND delete_after IS NULL', [batchId])).toHaveLength(1);
  });

  it('charges once when the same photo is sent several times at once', async () => {
    const fingerprint = newFingerprint();
    const replies = await Promise.all([1, 2, 3, 4].map(() => put({ fingerprint })));
    expect(replies.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
    expect(await sql('SELECT 1 FROM app.stored_objects WHERE batch_id = $1 AND delete_after IS NULL', [batchId])).toHaveLength(1);
  });

  it('reports a file that storage no longer has', async () => {
    const { id } = await save();
    storage.files.clear();
    expect((await user.agent.get(`/api/batches/${batchId}/photos/${id}/output`)).status).toBe(404);
  });

  it('knows every flag the database allows', async () => {
    const [row] = await sql("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'images_quality_flags_check'");
    const allowed = [...row!.def.matchAll(/'(\w+)'/g)].map((match: RegExpMatchArray) => match[1]);
    expect(new Set(allowed)).toEqual(new Set(photoFlagSchema.options));
  });

  it('keeps the crop inside the photo', async () => {
    const photo = await save({ details: { crop: { centreX: 0, centreY: 0, height: 90_000, angle: 0 } } });
    expect(photo.crop!.width).toBe(2000);
    expect(photo.crop!.centreX).toBe(1000);
  });

  it('reports a crop with fewer pixels than the finished photo', async () => {
    const flagsOf = async (height: number) => (await save({ details: { crop: { centreX: 1000, centreY: 1400, height, angle: 0 } } })).flags;
    expect(await flagsOf(531)).toEqual([]);
    expect(await flagsOf(530)).toEqual(['low_resolution']);
  });

  it('can be saved again after being taken out', async () => {
    const fingerprint = newFingerprint();
    const { id } = await save({ fingerprint });
    const res = await user.agent.delete(`/api/batches/${batchId}/photos/${id}/output`);
    expect(photoSchema.parse(res.body.data)).toMatchObject({ status: 'skipped', output: null });
    expect((await user.agent.get(`/api/batches/${batchId}/photos/${id}/output`)).status).toBe(404);
    expect((await user.agent.get(`/api/batches/${batchId}/download`)).status).toBe(404);
    expect((await save({ fingerprint })).output).not.toBeNull();
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
  });
});

describe('files that are not finished photos', () => {
  it.each([
    ['a program', Buffer.from('MZ this is not a photo')],
    ['an SVG', Buffer.from('<svg onload="alert(1)"/>')],
    ['a tiny file', Buffer.from('x')],
    ['only the signature of a JPEG', Buffer.from([0xff, 0xd8, 0xff])],
    ['a photo of another size, such as an original', finishedFile(4000, 3000)],
    ['a photo one pixel too wide', finishedFile(414, 531)],
    ['a PNG declared as JPEG', finishedFile(413, 531, 'png')],
  ])('refuses %s', async (_name, content) => {
    expect(await refusal({ content })).toEqual([400, 'INVALID_PHOTO']);
    await expectNoTrace();
  });

  it('refuses files far larger than a photo of this size, before storing them', async () => {
    let stored = false;
    storage.hooks.afterPut = async () => void (stored = true);
    expect(await refusal({ content: finishedFile(413, 531, 'jpeg', 413 * 531 * 4 + 70_000) })).toEqual([413, 'PAYLOAD_TOO_LARGE']);
    expect(stored).toBe(false);
    await expectNoTrace();
  });

  it('refuses a file damaged on the way, then accepts the retry', async () => {
    const fingerprint = newFingerprint();
    expect(await refusal({ fingerprint, sha256: '0'.repeat(64) })).toEqual([503, 'SERVICE_UNAVAILABLE']);
    await expectNoTrace();
    await save({ fingerprint });
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
  });

  it('refuses invalid details', async () => {
    const bad = [{ crop: { centreX: 1 } }, { flags: ['handsome'] }, { size: { width: 0, height: 1 } }, { crc32: -1 }, { name: '' }, { format: 'gif' }];
    for (const details of bad) expect(await refusal({ details })).toEqual([400, 'VALIDATION_FAILED']);
    const broken = await user.agent
      .put(`/api/batches/${batchId}/photos/${newFingerprint()}`)
      .set({ 'Content-Type': 'application/octet-stream', 'X-Photo-Details': '%', 'X-Content-SHA256': '0'.repeat(64) })
      .send(Buffer.from('x'));
    expect(broken.body.error.code).toBe('VALIDATION_FAILED');
    expect(await refusal({ fingerprint: 'abc' })).toEqual([400, 'VALIDATION_FAILED']);
  });
});

describe('limits', () => {
  it('never exceeds the batch limit when photos arrive in parallel', async () => {
    await setPlan(1_000_000, 50);
    const replies = await Promise.all(Array.from({ length: 12 }, () => put()));
    expect(replies.filter((res) => res.status === 200)).toHaveLength(5);
    expect(replies.filter((res) => res.body.error?.code === 'BATCH_LIMIT')).toHaveLength(7);
    expect(await usage()).toEqual({ used: 5, reserved: 0 });
  });

  it('still replaces photos in a full batch', async () => {
    await setPlan(1_000_000, 50);
    const fingerprint = newFingerprint();
    await save({ fingerprint });
    for (let i = 0; i < 4; i++) await save();
    expect(await refusal()).toEqual([409, 'BATCH_LIMIT']);
    await save({ fingerprint });
  });

  it('stops at the monthly limit, across batches', async () => {
    await setPlan(1_000_000, 5);
    for (let i = 0; i < 5; i++) await save();
    ({ batchId } = await sizedBatch(user));
    expect(await refusal()).toEqual([409, 'MONTH_LIMIT']);
  });

  it('refuses formats outside the plan', async () => {
    const png = { content: finishedFile(413, 531, 'png'), details: { format: 'png' } };
    expect(await refusal(png)).toEqual([403, 'PLAN_NOT_AVAILABLE']);
    await setPlan(1_000_000);
    expect((await save(png)).output!.format).toBe('png');
  });

  it('limits the total size of a batch, without counting a version being replaced', async () => {
    await setPlan(1_000);
    const fingerprint = newFingerprint();
    await save({ fingerprint, content: finishedFile(413, 531, 'jpeg', 800) });
    expect(await refusal({ content: finishedFile(413, 531, 'jpeg', 300) })).toEqual([413, 'PAYLOAD_TOO_LARGE']);
    await save({ fingerprint, content: finishedFile(413, 531, 'jpeg', 700) });
  });

  it('limits how often a user can save', async () => {
    const keys: string[] = [];
    // Creating the batch and choosing its size count as well.
    const uploadLimiter = { limit: async ({ key }: { key: string }) => ({ success: keys.push(key) < 3 }) };
    ({ app } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase, uploadLimiter }));
    user = await signIn(app, supabase);
    ({ batchId } = await sizedBatch(user));
    expect(await refusal()).toEqual([429, 'RATE_LIMITED']);
    expect(new Set(keys)).toEqual(new Set([`user:${user.id}`]));
  });
});

describe('interrupted saves', () => {
  it('returns the quota when storage fails, and can be retried', async () => {
    const fingerprint = newFingerprint();
    storage.failing.put = true;
    expect(await refusal({ fingerprint })).toEqual([503, 'SERVICE_UNAVAILABLE']);
    await expectNoTrace();
    storage.failing.put = false;
    await save({ fingerprint });
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
  });

  it('refuses a photo whose batch is deleted, or gets another size, while it arrives', async () => {
    storage.hooks.afterPut = async () => {
      storage.hooks.afterPut = undefined;
      await user.agent.put(`/api/batches/${batchId}/size`).send({ presetId: SQUARE });
    };
    expect(await refusal()).toEqual([409, 'BATCH_NOT_READY']);
    presetId = SQUARE;
    storage.hooks.afterPut = async () => {
      const res = await user.agent.delete(`/api/batches/${batchId}`);
      // The file still arriving keeps the batch from being reported as deleted.
      expect(res.body.data.status).toBe('deleting');
    };
    expect(await refusal({ content: finishedFile(600, 600) })).toEqual([409, 'BATCH_CLOSED']);
    expect(await usage()).toEqual({ used: 0, reserved: 0 });
  });

  it('refuses a photo that took too long', async () => {
    storage.hooks.afterPut = async () => void (await sql('UPDATE app.stored_objects SET delete_after = now() WHERE batch_id = $1', [batchId]));
    expect(await refusal()).toEqual([503, 'SERVICE_UNAVAILABLE']);
    await expectNoTrace();
  });
});

describe('photo size', () => {
  const change = (id: string) => user.agent.put(`/api/batches/${batchId}/size`).send({ presetId: id });

  it('removes finished photos of the old size, which are then replaced for free', async () => {
    const fingerprint = newFingerprint();
    await save({ fingerprint });
    expect((await change(presetId)).body.data.photos[0].output).not.toBeNull();
    const batch = batchSchema.parse((await change(SQUARE)).body.data);
    expect(batch).toMatchObject({ status: 'open', preset: { id: SQUARE }, photos: [{ output: null, crop: null }] });
    expect(await refusal({ fingerprint })).toEqual([409, 'BATCH_NOT_READY']);
    presetId = SQUARE;
    await save({ fingerprint, content: finishedFile(600, 600) });
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
  });

  it('refuses unknown sizes, and photos for a batch without one', async () => {
    expect((await change(randomUUID())).status).toBe(400);
    batchId = await user.createBatch();
    expect(await refusal()).toEqual([409, 'BATCH_NOT_READY']);
  });
});

describe('access', () => {
  it("does not reach other users' batches or photos", async () => {
    const { id } = await save();
    const other = await signIn(app, supabase);
    expect((await savePhoto(other, batchId, presetId)).status).toBe(404);
    expect((await other.agent.get(`/api/batches/${batchId}/photos/${id}/output`)).status).toBe(404);
    expect((await other.agent.delete(`/api/batches/${batchId}/photos/${id}/output`)).status).toBe(404);
    expect((await other.agent.get(`/api/batches/${batchId}`)).status).toBe(404);
    // Another batch of the same user is no way in either.
    const own = await user.createBatch();
    expect((await user.agent.get(`/api/batches/${own}/photos/${id}/output`)).status).toBe(404);
    expect((await other.agent.put(`/api/batches/${batchId}/size`).send({ presetId: SQUARE })).status).toBe(404);
    expect((await getBatch()).photos[0]!.output).not.toBeNull();
  });

  it('requires a session, our own origin and an open batch', async () => {
    const path = `/api/batches/${batchId}/photos/${newFingerprint()}`;
    expect((await request(app).put(path).set('Origin', WEB_ORIGIN)).status).toBe(401);
    expect((await put().set('Origin', 'https://evil.example')).status).toBe(403);
    const { id } = await save();
    await sql("UPDATE app.upload_batches SET created_at = now() - interval '2 days', expires_at = now() WHERE id = $1", [batchId]);
    expect(await refusal()).toEqual([409, 'BATCH_CLOSED']);
    expect((await user.agent.get(`/api/batches/${batchId}/photos/${id}/output`)).status).toBe(404);
    expect((await user.agent.delete(`/api/batches/${batchId}/photos/${id}/output`)).status).toBe(409);
  });
});

describe('new backgrounds', () => {
  const backgrounds = async () => (await user.agent.get('/api/account')).body.data.usage.backgrounds as number;
  const allow = (perMonth: number | null, full = false) =>
    sql(
      `UPDATE app.plans SET max_backgrounds_per_period = $2, full_backgrounds = $3
       WHERE id = (SELECT plan_id FROM app.subscriptions WHERE user_id = $1 AND ended_at IS NULL)`,
      [user.id, perMonth, full],
    );

  it('counts each photo once, and only those with a new background', async () => {
    const fingerprint = newFingerprint();
    await save();
    expect(await backgrounds()).toBe(0);
    expect(await save({ fingerprint, details: { background: WHITE } })).toMatchObject({ background: WHITE });
    await save({ fingerprint, details: { background: WHITE } });
    expect(await backgrounds()).toBe(1);
    // The original background comes back, but the photo stays counted.
    expect(await save({ fingerprint })).toMatchObject({ background: null });
    expect(await backgrounds()).toBe(1);
  });

  it('stops at the monthly limit, but not for photos counted before', async () => {
    await setPlan(1e6);
    await allow(1);
    const fingerprint = newFingerprint();
    await save({ fingerprint, details: { background: WHITE } });
    expect(await refusal({ details: { background: WHITE } })).toEqual([409, 'BACKGROUND_LIMIT']);
    await save({ fingerprint, details: { background: WHITE } });
    await save();
    expect(await usage()).toEqual({ used: 2, reserved: 0 });
  });

  it('does not exceed the limit when photos arrive at the same time', async () => {
    await setPlan(1e6);
    await allow(2);
    const answers = await Promise.all(Array.from({ length: 5 }, () => put({ details: { background: WHITE } })));
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 200, 409, 409, 409]);
    expect(await backgrounds()).toBe(2);
    expect(await usage()).toEqual({ used: 2, reserved: 0 });
  });

  it('does not count a photo that was refused', async () => {
    expect((await put({ content: finishedFile(400, 531), details: { background: WHITE } })).status).toBe(400);
    expect(await backgrounds()).toBe(0);
  });

  it('keeps other colours and improved cutouts for paid plans', async () => {
    const blue = { colour: '#3f7fd6', improved: false };
    const improved = { ...WHITE, improved: true };
    for (const background of [blue, improved]) {
      expect(await refusal({ details: { background } })).toEqual([403, 'PLAN_NOT_AVAILABLE']);
    }
    await setPlan(1e6);
    await allow(null, true);
    for (const background of [blue, improved]) expect(await save({ details: { background } })).toMatchObject({ background });
  });

  it('accepts only real colours, and transparency only in PNG files', async () => {
    for (const colour of ['white', '#fff', 'url(x)', 'transparent']) {
      expect((await put({ details: { background: { colour, improved: false } } })).status, colour).toBe(400);
    }
  });
});
