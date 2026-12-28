import { batchSchema } from '@batch-id/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/config/logger.ts';
import { cleanUp } from '../../src/modules/batches/cleanup.ts';
import { startFakeSupabase } from '../support/fake-supabase.ts';
import { savePhoto, sizedBatch } from '../support/finished-photo.ts';
import { createMemoryStorage } from '../support/memory-storage.ts';
import { signIn, type TestUser } from '../support/session.ts';
import { createTestApp } from '../support/test-app.ts';
import { createTestDatabase } from './test-database.ts';

const useDatabase = createTestDatabase();
const sql = async (text: string, values: unknown[] = []) => (await useDatabase((db) => db.query(text, values))).rows;
const logger = createLogger('fatal', { write: () => undefined });

let supabase: Awaited<ReturnType<typeof startFakeSupabase>>;
let storage: ReturnType<typeof createMemoryStorage>;
let user: TestUser;
let batchId: string;
let presetId: string;

beforeAll(async () => {
  supabase = await startFakeSupabase();
  // Files left by other tests belong to storage that no longer exists, and would fill up each run.
  await sql('UPDATE app.stored_objects SET deleted_at = now() WHERE deleted_at IS NULL');
  await sql("UPDATE app.upload_batches SET expires_at = greatest(created_at, now()) + interval '1 day' WHERE status = 'open'");
});
afterAll(() => supabase.close());
beforeEach(async () => {
  storage = createMemoryStorage();
  const { app } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase, storage: storage.storage });
  user = await signIn(app, supabase);
  ({ batchId, presetId } = await sizedBatch(user));
});

const run = () => cleanUp(useDatabase, storage.storage, logger);
const save = async (count = 1) => {
  for (let i = 0; i < count; i++) expect((await savePhoto(user, batchId, presetId)).status).toBe(200);
};
const status = async () => (await sql('SELECT status FROM app.upload_batches WHERE id = $1', [batchId]))[0]!.status;
const usage = async () => (await sql('SELECT used, reserved FROM app.usage_records WHERE user_id = $1', [user.id]))[0];
const expire = () =>
  sql("UPDATE app.upload_batches SET created_at = now() - interval '2 days', expires_at = now() - interval '1 second' WHERE id = $1", [batchId]);
const makeDue = (limit = 100) =>
  sql(
    `UPDATE app.stored_objects SET delete_after = now()
     WHERE id IN (SELECT id FROM app.stored_objects WHERE batch_id = $1 AND deleted_at IS NULL LIMIT $2)`,
    [batchId, limit],
  );
const rowsLeft = async () =>
  (
    await sql(
      `SELECT (SELECT count(*) FROM app.images WHERE batch_id = $1)
         + (SELECT count(*) FROM app.stored_objects WHERE batch_id = $1) AS count`,
      [batchId],
    )
  )[0]!.count;

describe('paid plans', () => {
  const setPlan = (plan: string) => sql("SELECT app.set_plan($1, $2, 'admin')", [user.id, plan]);
  const paidUntil = (days: number | null) =>
    sql("UPDATE app.users SET paid_until = (now() AT TIME ZONE 'UTC')::date + $2::integer WHERE id = $1", [user.id, days]);
  const active = async () => (await sql('SELECT plan_id, source FROM app.subscriptions WHERE user_id = $1 AND ended_at IS NULL', [user.id]))[0];

  it('end after the last paid day, and never without one', async () => {
    await setPlan('pro');
    for (const days of [null, 0, 30]) {
      await paidUntil(days);
      await run();
      expect(await active(), String(days)).toEqual({ plan_id: 'pro', source: 'admin' });
    }
    await paidUntil(-1);
    await run();
    expect(await active()).toEqual({ plan_id: 'free', source: 'expired' });
    // Photos stay as long as was promised when the batch was made.
    expect(await status()).toBe('open');
    await run();
    expect(await sql('SELECT 1 FROM app.subscriptions WHERE user_id = $1', [user.id])).toHaveLength(3);
  });

  it('can be given again after they have ended', async () => {
    await setPlan('basic');
    await paidUntil(-10);
    await run();
    await setPlan('pro');
    await run();
    expect(await active()).toEqual({ plan_id: 'pro', source: 'admin' });
    expect(await sql('SELECT paid_until FROM app.users WHERE id = $1', [user.id])).toEqual([{ paid_until: null }]);
  });

  it('do not end if a payment arrives at the last moment', async () => {
    await setPlan('pro');
    await paidUntil(30);
    expect(await sql('SELECT app.end_paid_plan($1) AS ended', [user.id])).toEqual([{ ended: false }]);
    expect((await active())!.plan_id).toBe('pro');
  });
});

describe('cleanup', () => {
  it('deletes the files of an expired batch and everything known about its photos', async () => {
    await save(2);
    await run();
    expect([await status(), storage.files.size]).toEqual(['open', 2]);
    await expire();
    await run();
    expect(storage.files.size).toBe(0);
    expect(await rowsLeft()).toBe('0');
    const [batch] = await sql('SELECT status, photo_count, deleted_at FROM app.upload_batches WHERE id = $1', [batchId]);
    expect(batch).toEqual({ status: 'deleted', photo_count: 2, deleted_at: expect.any(Date) });
    // Deleting photos does not give the monthly allowance back.
    expect(await usage()).toEqual({ used: 2, reserved: 0 });
  });

  it('does not report a batch as deleted while storage fails, and retries later', async () => {
    await save(2);
    storage.failing.delete = true;
    const res = await user.agent.delete(`/api/batches/${batchId}`);
    expect(batchSchema.parse(res.body.data)).toMatchObject({ status: 'deleting', deletedAt: null, photos: [] });
    await makeDue();
    await run();
    expect([await status(), storage.files.size]).toEqual(['deleting', 2]);
    storage.failing.delete = false;
    // Failed deletions wait before they are tried again.
    await run();
    expect(await status()).toBe('deleting');
    const waits = await sql('SELECT delete_attempts, delete_after > now() AS waiting FROM app.stored_objects WHERE batch_id = $1', [batchId]);
    expect(waits).toEqual([{ delete_attempts: 2, waiting: true }, { delete_attempts: 2, waiting: true }]);
    // Only one file can be deleted at first, as after an interruption.
    await makeDue(1);
    await run();
    expect([await status(), storage.files.size]).toEqual(['deleting', 1]);
    await makeDue();
    await run();
    expect([await status(), storage.files.size]).toEqual(['deleted', 0]);
    await run();
    expect(await status()).toBe('deleted');
  });

  it('deletes replaced photos and keeps the current ones', async () => {
    const fingerprint = 'a'.repeat(64);
    for (let i = 0; i < 2; i++) await savePhoto(user, batchId, presetId, { fingerprint });
    expect(storage.files.size).toBe(2);
    await run();
    expect(storage.files.size).toBe(1);
    expect((await user.agent.get(`/api/batches/${batchId}/download`)).status).toBe(200);
  });

  it('deletes the file of a save that never finished, and returns its quota', async () => {
    const begin = `SELECT * FROM app.begin_save($1, $2, $3, $4, 'jpeg', 100, 1, $5)`;
    const key = `output/${batchId}`;
    expect((await sql(begin, [user.id, batchId, Buffer.alloc(32), presetId, key]))[0]).toMatchObject({ outcome: 'ok' });
    storage.files.set(key, Buffer.from('partial'));
    await run();
    expect([storage.files.size, await usage()]).toEqual([1, { used: 0, reserved: 1 }]);
    await makeDue();
    await sql('UPDATE app.quota_reservations SET expires_at = now() WHERE batch_id = $1', [batchId]);
    await run();
    expect([storage.files.size, await usage()]).toEqual([0, { used: 0, reserved: 0 }]);
  });

  it('can run several times at once', async () => {
    await save(3);
    await expire();
    await Promise.all([run(), run(), run()]);
    await run();
    expect([await status(), storage.files.size]).toEqual(['deleted', 0]);
  });

  it('reports a database failure, so that the run counts as failed', async () => {
    await expect(cleanUp(() => Promise.reject(new Error('down')), storage.storage, logger)).rejects.toThrow('down');
  });
});

it('deletes a batch at once when the user asks', async () => {
  await save(2);
  const res = await user.agent.delete(`/api/batches/${batchId}`);
  expect(batchSchema.parse(res.body.data)).toMatchObject({ status: 'deleted', deletedAt: expect.any(String), photos: [] });
  expect(storage.files.size).toBe(0);
});
