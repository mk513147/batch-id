import pg from 'pg';
import type { UseDatabase } from '../../src/db/client.ts';

/** Integration tests may erase data, so they refuse to run against anything but a *_test database. */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('Set TEST_DATABASE_URL to run integration tests. See docs/DEVELOPMENT_GUIDE.md.');
  if (!new URL(url).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must name a database ending in _test.');
  }
  return url;
}

/**
 * Pooled connections, like Hyperdrive provides in production. Opening one for every request makes these
 * tests several times slower. database.test.ts covers the real client.
 */
export function createTestDatabase(): UseDatabase {
  const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 10, allowExitOnIdle: true });
  return async (work) => {
    const client = await pool.connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  };
}
