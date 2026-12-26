import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './test-database.ts';

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 20 });
afterAll(() => pool.end());

let userId: string;

async function createUser(): Promise<string> {
  const id = randomUUID();
  await pool.query('SELECT app.ensure_user($1, $2)', [id, `${id}@example.com`]);
  return id;
}

async function createBatch(owner = userId): Promise<string> {
  const { rows } = await pool.query(
    "INSERT INTO app.upload_batches (user_id, request_key, expires_at) VALUES ($1, $2, now() + interval '1 day') RETURNING id",
    [owner, randomUUID()],
  );
  return rows[0].id;
}

async function reserve(batchId: string, count: number, options: { key?: string; ttl?: string; user?: string } = {}) {
  const { rows } = await pool.query('SELECT * FROM app.reserve_quota($1, $2, $3, $4, $5)', [
    options.user ?? userId,
    batchId,
    options.key ?? randomUUID(),
    count,
    options.ttl ?? '30 minutes',
  ]);
  return rows[0] as { outcome: string; reservation_id: string | null };
}

async function settle(reservationId: string | null, consumed: number): Promise<string> {
  return (await pool.query('SELECT app.settle_quota($1, $2) AS outcome', [reservationId, consumed])).rows[0].outcome;
}

async function usage(user = userId) {
  const { rows } = await pool.query('SELECT used, reserved FROM app.usage_records WHERE user_id = $1', [user]);
  return rows[0];
}

const setPlan = (plan: string, source: string, user = userId) =>
  pool.query('SELECT app.set_plan($1, $2, $3) AS outcome', [user, plan, source]).then((r) => r.rows[0].outcome);

beforeEach(async () => {
  userId = await createUser();
});

// The Free plan allows 5 photos per batch and 50 per month.
describe('quota limits', () => {
  it('counts photos across uploads in one batch', async () => {
    const batch = await createBatch();
    expect((await reserve(batch, 3)).outcome).toBe('ok');
    expect((await reserve(batch, 3)).outcome).toBe('batch_limit');
    expect((await reserve(batch, 2)).outcome).toBe('ok');
    expect(await usage()).toEqual({ used: 0, reserved: 5 });
  });

  it('never exceeds the batch limit under parallel uploads', async () => {
    const batch = await createBatch();
    const outcomes = (await Promise.all(Array.from({ length: 20 }, () => reserve(batch, 1)))).map((r) => r.outcome);
    expect(outcomes.filter((o) => o === 'ok')).toHaveLength(5);
    expect(outcomes.filter((o) => o === 'batch_limit')).toHaveLength(15);
    expect(await usage()).toEqual({ used: 0, reserved: 5 });
  });

  it('never exceeds the monthly limit under parallel batches', async () => {
    const batches = await Promise.all(Array.from({ length: 15 }, () => createBatch()));
    const outcomes = (await Promise.all(batches.map((batch) => reserve(batch, 5)))).map((r) => r.outcome);
    expect(outcomes.filter((o) => o === 'ok')).toHaveLength(10);
    expect(outcomes.filter((o) => o === 'period_limit')).toHaveLength(5);
    expect(await usage()).toEqual({ used: 0, reserved: 50 });
  });

  it('keeps usage when the plan changes', async () => {
    const { reservation_id } = await reserve(await createBatch(), 5);
    await settle(reservation_id, 5);
    expect(await setPlan('pro', 'admin')).toBe('ok');
    expect((await reserve(await createBatch(), 200)).outcome).toBe('ok');
    expect(await usage()).toEqual({ used: 5, reserved: 200 });
  });

  it("rejects another user's batch and closed batches", async () => {
    const batch = await createBatch();
    expect((await reserve(batch, 1, { user: await createUser() })).outcome).toBe('batch_closed');
    await pool.query("UPDATE app.upload_batches SET status = 'deleting' WHERE id = $1", [batch]);
    expect((await reserve(batch, 1)).outcome).toBe('batch_closed');
  });
});

describe('settlement', () => {
  it('charges accepted photos and returns the rest', async () => {
    const batch = await createBatch();
    const { reservation_id } = await reserve(batch, 5);
    expect(await settle(reservation_id, 2)).toBe('ok');
    expect(await usage()).toEqual({ used: 2, reserved: 0 });
    expect((await reserve(batch, 3)).outcome).toBe('ok');
  });

  it('charges once when settled repeatedly in parallel', async () => {
    const { reservation_id } = await reserve(await createBatch(), 3);
    const outcomes = await Promise.all(Array.from({ length: 8 }, () => settle(reservation_id, 3)));
    expect(outcomes.filter((o) => o === 'ok')).toHaveLength(1);
    expect(await usage()).toEqual({ used: 3, reserved: 0 });
  });

  it('refuses to charge more than was reserved', async () => {
    const { reservation_id } = await reserve(await createBatch(), 2);
    await expect(settle(reservation_id, 3)).rejects.toThrow(/between 0 and 2/);
    expect(await usage()).toEqual({ used: 0, reserved: 2 });
  });
});

describe('retries', () => {
  it('does not charge the same upload twice', async () => {
    const batch = await createBatch();
    const key = randomUUID();
    const first = await reserve(batch, 1, { key });
    expect((await reserve(batch, 1, { key })).outcome).toBe('in_progress');
    await settle(first.reservation_id, 1);
    expect(await reserve(batch, 1, { key })).toEqual({ outcome: 'already_done', reservation_id: first.reservation_id });
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
  });

  it('lets a failed upload be tried again', async () => {
    const batch = await createBatch();
    const key = randomUUID();
    await settle((await reserve(batch, 1, { key })).reservation_id, 0);
    const retry = await reserve(batch, 1, { key });
    expect(retry.outcome).toBe('ok');
    expect(await settle(retry.reservation_id, 1)).toBe('ok');
    expect(await usage()).toEqual({ used: 1, reserved: 0 });
  });

  it('returns abandoned quota, and refuses a late settlement', async () => {
    const batch = await createBatch();
    const abandoned = await reserve(batch, 5, { ttl: '-1 second' });
    expect((await reserve(batch, 5)).outcome).toBe('ok');
    expect(await settle(abandoned.reservation_id, 5)).toBe('released');
    expect(await usage()).toEqual({ used: 0, reserved: 5 });
  });
});

describe('plans', () => {
  it('lets users choose only self-service plans', async () => {
    expect(await setPlan('pro', 'user')).toBe('plan_not_available');
    expect(await setPlan('pro', 'admin')).toBe('ok');
    expect(await setPlan('free', 'user')).toBe('ok');
    expect(await setPlan('missing', 'admin')).toBe('plan_not_available');
    expect(await setPlan('free', 'admin', randomUUID())).toBe('user_not_found');
  });

  it('keeps one active subscription under parallel first requests', async () => {
    const id = randomUUID();
    await Promise.all(Array.from({ length: 10 }, () => pool.query('SELECT app.ensure_user($1, $2)', [id, 'a@example.com'])));
    const { rows } = await pool.query('SELECT plan_id FROM app.subscriptions WHERE user_id = $1', [id]);
    expect(rows).toEqual([{ plan_id: 'free' }]);
  });
});

describe('ownership', () => {
  it("cannot attach an image to another user's batch", async () => {
    const batch = await createBatch();
    const insert = pool.query(
      "INSERT INTO app.images (batch_id, user_id, original_name, status, content_sha256) VALUES ($1, $2, 'a.jpg', 'ready', $3)",
      [batch, await createUser(), Buffer.alloc(32)],
    );
    await expect(insert).rejects.toThrow(/foreign key/);
  });
});
