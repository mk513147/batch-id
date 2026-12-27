import { accountSchema, plansSchema } from '@batch-id/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startFakeSupabase } from '../support/fake-supabase.ts';
import { createTestApp, WEB_ORIGIN } from '../support/test-app.ts';
import { createTestDatabase } from './test-database.ts';

const useDatabase = createTestDatabase();
let supabase: Awaited<ReturnType<typeof startFakeSupabase>>;
let app: ReturnType<typeof createTestApp>['app'];

beforeAll(async () => {
  supabase = await startFakeSupabase();
  app = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase }).app;
});
afterAll(() => supabase.close());

async function signIn(providers = ['email']) {
  const user = supabase.addUser({ providers });
  const agent = request.agent(app);
  await agent.post('/api/auth/sign-in').set('Origin', WEB_ORIGIN).send({ email: user.email, password: user.password });
  return { user, agent };
}

describe('account', () => {
  it('requires a session', async () => {
    const res = await request(app).get('/api/account');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('creates the account on first use, on the default plan with no usage', async () => {
    const { user, agent } = await signIn();
    const responses = await Promise.all([1, 2, 3].map(() => agent.get('/api/account')));
    for (const res of responses) {
      const account = accountSchema.parse(res.body.data);
      expect(account).toMatchObject({ email: user.email, plan: { id: 'free' }, usage: { used: 0, reserved: 0, usedByOthers: 0 } });
      expect(account.usage.periodStart).toMatch(/-01$/);
      expect(account.usage.periodEnd > account.usage.periodStart).toBe(true);
    }
  });

  it('knows whether there is a password to change', async () => {
    const hasPassword = async (providers: string[]) => (await (await signIn(providers)).agent.get('/api/account')).body.data.hasPassword;
    expect([await hasPassword(['email']), await hasPassword(['google']), await hasPassword(['email', 'google'])]).toEqual([true, false, true]);
  });

  it('refuses plans that are not self-service', async () => {
    const { agent } = await signIn();
    const choose = (planId: string) => agent.put('/api/account/plan').set('Origin', WEB_ORIGIN).send({ planId });
    expect((await choose('pro')).body.error.code).toBe('PLAN_NOT_AVAILABLE');
    expect((await choose('free')).body.data.plan.id).toBe('free');
  });

  it('shows each user only their own account', async () => {
    const [first, second] = [await signIn(), await signIn()];
    await first.agent.get('/api/account');
    await useDatabase((db) => db.query("SELECT app.set_plan($1, 'pro', 'admin')", [first.user.id]));
    expect((await first.agent.get('/api/account')).body.data).toMatchObject({ email: first.user.email, plan: { id: 'pro' } });
    const other = await second.agent.get(`/api/account?userId=${first.user.id}`);
    expect(other.body.data).toMatchObject({ email: second.user.email, plan: { id: 'free' } });
  });
});

it('lists plans without a session', async () => {
  const res = await request(app).get('/api/plans');
  const plans = plansSchema.parse(res.body.data);
  expect(plans.map((plan) => [plan.id, plan.maxImagesPerBatch, plan.maxImagesPerPeriod])).toEqual([
    ['free', 10, 50],
    ['basic', 100, 1000],
    ['pro', 500, 5000],
  ]);
  expect(plans.map((plan) => plan.prices)).toEqual([
    { inr: { month: 0, year: 0 }, usd: { month: 0, year: 0 } },
    { inr: { month: 149, year: 999 }, usd: { month: 5, year: 39 } },
    { inr: { month: 399, year: 2999 }, usd: { month: 15, year: 119 } },
  ]);
});
