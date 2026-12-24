import pg from 'pg';

const CONNECT_TIMEOUT_MS = 5_000;

export type Database = pg.ClientBase;

/** Runs work on a database connection that is closed afterwards. */
export type UseDatabase = <T>(work: (db: Database) => Promise<T>) => Promise<T>;

/**
 * Each request gets its own connection. Workers cannot share sockets between requests; in
 * production Hyperdrive does the pooling, so opening a client is cheap.
 */
export function createDatabase(connectionString: string): UseDatabase {
  return async (work) => {
    const client = new pg.Client({ connectionString, connectionTimeoutMillis: CONNECT_TIMEOUT_MS });
    // A connection lost mid-query also rejects that query. Without a listener it would be an uncaught error.
    client.on('error', () => {});
    await client.connect();
    try {
      return await work(client);
    } finally {
      await client.end();
    }
  };
}
