// Prepares the live database: applies migrations, and creates the login that the API uses. Safe to run again.
// Reads .env.production, and keeps the API's password there. See "Deploy" in docs/DEVELOPMENT_GUIDE.md.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const root = join(import.meta.dirname, '..');
const envFile = join(root, '.env.production');
process.loadEnvFile(envFile);
const url = new URL(process.env.DATABASE_URL);
const ca = join(root, 'db', 'supabase-ca.crt');

const verified = new URL(url);
verified.searchParams.set('sslmode', 'verify-full');
verified.searchParams.set('sslrootcert', ca);
const migrate = [join(root, 'node_modules/node-pg-migrate/bin/node-pg-migrate.js'), 'up', '-m', 'db/migrations'];
const { status } = spawnSync(process.execPath, [...migrate, '--migrations-schema', 'app', '--create-migrations-schema'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: verified.href },
});
if (status !== 0) process.exit(1);

let password = process.env.API_DATABASE_PASSWORD;
if (!password) {
  password = randomBytes(32).toString('hex');
  appendFileSync(envFile, `\n# Made by scripts/production-db.mjs: the database password of the API.\nAPI_DATABASE_PASSWORD=${password}\n`);
}

const client = new pg.Client({
  host: url.hostname,
  port: Number(url.port),
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  database: url.pathname.slice(1),
  ssl: { ca: readFileSync(ca, 'utf8') },
});
await client.connect();
try {
  const { rowCount } = await client.query("SELECT 1 FROM pg_roles WHERE rolname = 'batchid_api'");
  await client.query(`${rowCount ? 'ALTER' : 'CREATE'} ROLE batchid_api LOGIN PASSWORD ${client.escapeLiteral(password)}`);
  // It can read and change rows, but not tables, functions or anything outside this schema.
  await client.query(`
    GRANT USAGE ON SCHEMA app TO batchid_api;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO batchid_api;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA app TO batchid_api;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO batchid_api;
    REVOKE ALL ON app.pgmigrations FROM batchid_api;
    ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO batchid_api;
    ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT USAGE ON SEQUENCES TO batchid_api;
    ALTER DEFAULT PRIVILEGES IN SCHEMA app GRANT EXECUTE ON FUNCTIONS TO batchid_api;
  `);
  console.log('The database is ready.');
} finally {
  await client.end();
}
