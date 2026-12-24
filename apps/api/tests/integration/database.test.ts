import request from 'supertest';
import { expect, it } from 'vitest';
import { createDatabase } from '../../src/db/client.ts';
import { createTestApp } from '../support/test-app.ts';
import { testDatabaseUrl } from './test-database.ts';

const useDatabase = createDatabase(testDatabaseUrl());

it('reports ready against a real PostgreSQL server', async () => {
  const { app } = createTestApp({ useDatabase });
  expect((await request(app).get('/api/health/ready')).status).toBe(200);
});

it('closes the connection when the work fails', async () => {
  let pid: number | undefined;
  const failing = useDatabase(async (db) => {
    pid = (await db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]?.pid;
    throw new Error('work failed');
  });
  await expect(failing).rejects.toThrow('work failed');
  expect(pid).toBeTypeOf('number');
  await expect
    .poll(() =>
      useDatabase(async (db) => (await db.query('SELECT 1 FROM pg_stat_activity WHERE pid = $1', [pid])).rowCount),
    )
    .toBe(0);
});
