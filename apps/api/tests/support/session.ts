import { createHash, randomUUID } from 'node:crypto';
import { batchSchema, UPLOAD_CONTENT_TYPE } from '@batch-id/contracts';
import request from 'supertest';
import type { startFakeSupabase } from './fake-supabase.ts';
import { WEB_ORIGIN, type createTestApp } from './test-app.ts';

type App = ReturnType<typeof createTestApp>['app'];
type Supabase = Awaited<ReturnType<typeof startFakeSupabase>>;

/** Signs in a new user. Every write carries the web app's origin, as a browser's would. */
export async function signIn(app: App, supabase: Supabase) {
  const { id, email, password } = supabase.addUser();
  const agent = request.agent(app).set('Origin', WEB_ORIGIN);
  await agent.post('/api/auth/sign-in').send({ email, password });

  const createBatch = async () => {
    const res = await agent.post('/api/batches').send({ requestKey: randomUUID() });
    return batchSchema.parse(res.body.data).id;
  };
  /** Sends unique bytes that start like a real file. */
  const addFile = (batchId: string, { kind = 'photo', name = 'me.jpg' } = {}) => {
    const content = Buffer.from(`${kind === 'photo' ? '\xff\xd8\xff' : 'PK\x03\x04'}${randomUUID()}`, 'latin1');
    return agent
      .put(`/api/batches/${batchId}/uploads/${randomUUID()}`)
      .set('Content-Type', UPLOAD_CONTENT_TYPE)
      .set('X-Upload-Kind', kind)
      .set('X-File-Name', encodeURIComponent(name))
      .set('X-Content-SHA256', createHash('sha256').update(content).digest('hex'))
      .send(content);
  };
  return { id, agent, createBatch, addFile };
}
export type TestUser = Awaited<ReturnType<typeof signIn>>;
