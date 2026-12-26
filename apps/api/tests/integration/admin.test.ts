import { randomUUID } from 'node:crypto';
import { accountSchema, adminOverviewSchema, adminUserSchema, adminUsersSchema } from '@batch-id/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeSupabase } from '../support/fake-supabase.ts';
import { signIn, type TestUser } from '../support/session.ts';
import { createTestApp } from '../support/test-app.ts';
import { createTestDatabase } from './test-database.ts';

const useDatabase = createTestDatabase();
let supabase: Awaited<ReturnType<typeof startFakeSupabase>>;
let app: ReturnType<typeof createTestApp>['app'];
let logs: () => string;
let admin: TestUser;
let user: TestUser;

const setAdmin = (id: string, value: boolean) =>
  useDatabase((db) => db.query('UPDATE app.users SET is_admin = $2 WHERE id = $1', [id, value]));
const accountOf = async ({ agent }: TestUser) => accountSchema.parse((await agent.get('/api/account')).body.data);

beforeAll(async () => {
  supabase = await startFakeSupabase();
  ({ app, logs } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase }));
});
afterAll(() => supabase.close());
beforeEach(async () => {
  [admin, user] = await Promise.all([signIn(app, supabase), signIn(app, supabase)]);
  await Promise.all([accountOf(admin), accountOf(user)]);
  await setAdmin(admin.id, true);
});

const assign = (as: TestUser, userId: string, planId: string) => as.agent.put(`/api/admin/users/${userId}/plan`).send({ planId });

describe('administration', () => {
  it('is refused to everyone else', async () => {
    expect((await request(app).get('/api/admin/users')).status).toBe(401);
    const attempts = [
      await user.agent.get('/api/admin/overview'),
      await user.agent.get('/api/admin/users'),
      await assign(user, user.id, 'pro'),
    ];
    for (const res of attempts) expect([res.status, res.body.error.code]).toEqual([403, 'ADMIN_ONLY']);
    expect(await accountOf(user)).toMatchObject({ isAdmin: false, plan: { id: 'free' } });
  });

  it('ends as soon as the right is taken away', async () => {
    expect((await accountOf(admin)).isAdmin).toBe(true);
    await setAdmin(admin.id, false);
    expect((await admin.agent.get('/api/admin/overview')).status).toBe(403);
    expect((await accountOf(admin)).isAdmin).toBe(false);
  });

  it('counts users and new ones', async () => {
    const read = async () => adminOverviewSchema.parse((await admin.agent.get('/api/admin/overview')).body.data);
    const before = await read();
    await accountOf(await signIn(app, supabase));
    const after = await read();
    expect([after.users - before.users, after.newUsers - before.newUsers]).toEqual([1, 1]);
  });

  it('lists users newest first and finds them by email', async () => {
    const page = adminUsersSchema.parse((await admin.agent.get('/api/admin/users')).body.data);
    const joined = page.users.map((item) => Date.parse(item.joinedAt));
    expect(joined).toEqual(joined.toSorted((a, b) => b - a));
    expect(page.users.map((item) => item.id)).toEqual(expect.arrayContaining([admin.id, user.id]));

    const { email } = await accountOf(user);
    const find = async (search: string) =>
      adminUsersSchema.parse((await admin.agent.get('/api/admin/users').query({ search })).body.data).users;
    expect(await find(` ${email.toUpperCase()} `)).toMatchObject([{ id: user.id, email, isAdmin: false, planId: 'free', used: 0 }]);
    // Not a wildcard.
    expect(await find('%')).toEqual([]);
  });

  it('continues a long list where the page before ended', async () => {
    const mark = randomUUID();
    await useDatabase((db) =>
      db.query("SELECT app.ensure_user(gen_random_uuid(), n || $1) FROM generate_series(1, 25) n", [`-${mark}@example.com`]),
    );
    const get = async (query: object) =>
      adminUsersSchema.parse((await admin.agent.get('/api/admin/users').query({ search: mark, ...query })).body.data);
    const first = await get({});
    const second = await get({ before: first.next });
    expect([first.users.length, second.users.length, second.next]).toEqual([20, 5, null]);
    expect(new Set([...first.users, ...second.users].map((item) => item.id)).size).toBe(25);
  });

  it('assigns plans, and records who did it without the email', async () => {
    const res = await assign(admin, user.id, 'pro');
    expect(adminUserSchema.parse(res.body.data)).toMatchObject({ id: user.id, planId: 'pro', maxImagesPerPeriod: 5000 });
    const { email, plan } = await accountOf(user);
    expect(plan.id).toBe('pro');
    const line = logs().split('\n').find((entry) => entry.includes('plan assigned'))!;
    expect(JSON.parse(line)).toMatchObject({ adminId: admin.id, userId: user.id, planId: 'pro' });
    expect(logs()).not.toContain(email);
  });

  it('refuses unknown users, plans and addresses', async () => {
    expect((await assign(admin, randomUUID(), 'pro')).status).toBe(404);
    expect((await assign(admin, user.id, 'gold')).body.error.code).toBe('PLAN_NOT_AVAILABLE');
    expect((await assign(admin, 'me', 'pro')).status).toBe(400);
  });
});
