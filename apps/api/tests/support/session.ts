import { randomUUID } from 'node:crypto';
import { batchSchema } from '@batch-id/contracts';
import request from 'supertest';
import type { startFakeSupabase } from './fake-supabase.ts';
import { WEB_ORIGIN, type createTestApp } from './test-app.ts';

type App = ReturnType<typeof createTestApp>['app'];
type Supabase = Awaited<ReturnType<typeof startFakeSupabase>>;

/** Signs in a new user, in a new browser unless one is given. Every write carries the web app's origin, as a browser's would. */
export async function signIn(app: App, supabase: Supabase, browser = request.agent(app)) {
  const { id, email, password } = supabase.addUser();
  const agent = browser.set('Origin', WEB_ORIGIN);
  await agent.post('/api/auth/sign-in').send({ email, password });

  const createBatch = async () => {
    const res = await agent.post('/api/batches').send({ requestKey: randomUUID() });
    return batchSchema.parse(res.body.data).id;
  };
  return { id, email, agent, createBatch };
}
export type TestUser = Awaited<ReturnType<typeof signIn>>;
