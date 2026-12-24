import { createHash, randomUUID } from 'node:crypto';
import { batchSchema, photoFlagSchema, presetsSchema, UPLOAD_CONTENT_TYPE } from '@batch-id/contracts';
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
let app: ReturnType<typeof createTestApp>['app'];
let user: Awaited<ReturnType<typeof signIn>>;
let batchId: string;
let presetId: string;

beforeAll(async () => {
  supabase = await startFakeSupabase();
});
afterAll(() => supabase.close());
beforeEach(async () => {
  ({ app } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase, storage: createMemoryStorage().storage }));
  user = await signIn();
  const res = await user.agent.post('/api/batches').set('Origin', WEB_ORIGIN).send({ requestKey: randomUUID() });
  batchId = batchSchema.parse(res.body.data).id;
  presetId = presetsSchema.parse((await user.agent.get('/api/presets')).body.data)[0]!.id;
});

async function signIn() {
  const { id, email, password } = supabase.addUser();
  const agent = request.agent(app);
  await agent.post('/api/auth/sign-in').set('Origin', WEB_ORIGIN).send({ email, password });
  return { id, agent };
}

async function addPhoto(kind = 'photo') {
  const content = Buffer.from(kind === 'photo' ? `\xff\xd8\xff${randomUUID()}` : `PK\x03\x04${randomUUID()}`, 'latin1');
  return user.agent
    .put(`/api/batches/${batchId}/uploads/${randomUUID()}`)
    .set('Origin', WEB_ORIGIN)
    .set('Content-Type', UPLOAD_CONTENT_TYPE)
    .set('X-Upload-Kind', kind)
    .set('X-File-Name', 'me.jpg')
    .set('X-Content-SHA256', createHash('sha256').update(content).digest('hex'))
    .send(content);
}

const process = (preset = presetId, as = user) =>
  as.agent.post(`/api/batches/${batchId}/process`).set('Origin', WEB_ORIGIN).send({ presetId: preset });
const jobs = () => sql("SELECT image_id FROM app.processing_jobs WHERE batch_id = $1 AND kind = 'analyse'", [batchId]);

describe('processing a batch', () => {
  it('queues every photo once, even if the request is repeated', async () => {
    await addPhoto();
    await addPhoto();
    const replies = await Promise.all([process(), process(), process()]);
    expect(replies.map((res) => res.status)).toEqual([200, 200, 200]);
    const batch = batchSchema.parse(replies[0]!.body.data);
    expect(batch.status).toBe('submitted');
    expect(batch.photos.map((photo) => photo.status)).toEqual(['processing', 'processing']);
    expect(await jobs()).toHaveLength(2);
  });

  it('closes the batch to more photos and other sizes', async () => {
    await addPhoto();
    await process();
    expect((await addPhoto()).body.error.code).toBe('BATCH_CLOSED');
    const presets = presetsSchema.parse((await user.agent.get('/api/presets')).body.data);
    expect((await process(presets[1]!.id)).body.error.code).toBe('BATCH_CLOSED');
    expect(await jobs()).toHaveLength(1);
  });

  it('refuses an empty batch, a ZIP that is still being opened and an unknown size', async () => {
    expect((await process()).body.error.code).toBe('BATCH_NOT_READY');
    await addPhoto();
    expect((await process(randomUUID())).status).toBe(400);
    await addPhoto('archive');
    expect((await process()).body.error.code).toBe('BATCH_NOT_READY');
    expect(await jobs()).toHaveLength(0);
  });

  it('refuses an expired batch', async () => {
    await addPhoto();
    await sql("UPDATE app.upload_batches SET created_at = now() - interval '2 days', expires_at = now() WHERE id = $1", [batchId]);
    expect((await process()).body.error.code).toBe('BATCH_CLOSED');
  });

  it("does not reach other users' batches or sizes", async () => {
    await addPhoto();
    const other = await signIn();
    expect((await process(presetId, other)).status).toBe(404);
    await other.agent.get('/api/account');
    const [own] = await sql(
      `INSERT INTO app.crop_presets (user_id, name, width_px, height_px, dpi, eye_line, head_height)
       VALUES ($1, 'Private', 300, 400, 300, 0.4, 0.6) RETURNING id`,
      [other.id],
    );
    const names = async (as: typeof user) =>
      presetsSchema.parse((await as.agent.get('/api/presets')).body.data).map((preset) => preset.name);
    expect(await names(other)).toContain('Private');
    expect(await names(user)).not.toContain('Private');
    expect((await process(own!.id)).status).toBe(400);
  });

  it('shows results without face positions', async () => {
    await addPhoto();
    await process();
    await sql(
      `UPDATE app.images SET status = 'needs_review', quality_flags = '{blurry}', detection = '{"leftEye": [1, 2]}', crop = '{"width": 3}'
       WHERE batch_id = $1`,
      [batchId],
    );
    const { photos } = (await user.agent.get(`/api/batches/${batchId}`)).body.data;
    expect(photos).toEqual([{ id: expect.any(String), name: 'me.jpg', status: 'needs_review', flags: ['blurry'] }]);
  });

  it('knows every flag the database allows', async () => {
    const [row] = await sql("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'images_quality_flags_check'");
    const allowed = [...row!.def.matchAll(/'(\w+)'/g)].map((match: RegExpMatchArray) => match[1]);
    expect(new Set(allowed)).toEqual(new Set(photoFlagSchema.options));
  });
});
