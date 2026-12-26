import { batchSchema, presetSchema, presetsSchema } from '@batch-id/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeSupabase } from '../support/fake-supabase.ts';
import { signIn, type TestUser } from '../support/session.ts';
import { createTestApp } from '../support/test-app.ts';
import { createTestDatabase } from './test-database.ts';

const useDatabase = createTestDatabase();
const custom = { name: ' Student ID ', width: 300, height: 400, dpi: 200, eyeLine: 0.45, headHeight: 0.6 };

let supabase: Awaited<ReturnType<typeof startFakeSupabase>>;
let user: TestUser;
let other: TestUser;

beforeAll(async () => {
  supabase = await startFakeSupabase();
});
afterAll(() => supabase.close());
beforeEach(async () => {
  const { app } = createTestApp({ env: { SUPABASE_URL: supabase.url }, useDatabase });
  [user, other] = await Promise.all([signIn(app, supabase), signIn(app, supabase)]);
});

const add = async (as = user) => presetSchema.parse((await as.agent.post('/api/presets').send(custom)).body.data);
const list = async (as = user) => presetsSchema.parse((await as.agent.get('/api/presets')).body.data);
const choose = (batchId: string, presetId: string) => user.agent.put(`/api/batches/${batchId}/size`).send({ presetId });

describe('custom photo sizes', () => {
  it('can be added, used for a batch and removed from the list', async () => {
    const preset = await add();
    expect(preset).toMatchObject({ ...custom, name: 'Student ID', own: true });
    expect(await list()).toContainEqual(preset);
    const batchId = await user.createBatch();
    expect(batchSchema.parse((await choose(batchId, preset.id)).body.data).preset).toEqual(preset);
    const left = presetsSchema.parse((await user.agent.delete(`/api/presets/${preset.id}`)).body.data);
    expect(left.some((item) => item.id === preset.id)).toBe(false);
    // The batch keeps it.
    expect(batchSchema.parse((await user.agent.get(`/api/batches/${batchId}`)).body.data).preset).toEqual(preset);
    expect((await choose(await user.createBatch(), preset.id)).status).toBe(400);
  });

  it('belong to one user, who cannot remove shared ones', async () => {
    const preset = await add(other);
    expect(await list()).not.toContainEqual(preset);
    expect((await user.agent.delete(`/api/presets/${preset.id}`)).status).toBe(404);
    expect((await choose(await user.createBatch(), preset.id)).status).toBe(400);
    const [shared] = await list();
    expect((await user.agent.delete(`/api/presets/${shared!.id}`)).status).toBe(404);
  });

  it('are limited in number', async () => {
    for (let i = 0; i < 20; i++) await add();
    expect((await user.agent.post('/api/presets').send(custom)).body.error.code).toBe('TOO_MANY_PRESETS');
  });
});
