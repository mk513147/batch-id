// Runs the API in the local Workers runtime, configured from the root .env file.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const envFile = process.env.BATCHID_ENV_FILE ?? join(root, '.env');
if (!existsSync(envFile)) {
  console.error('Create .env first. See .env.example.');
  process.exit(1);
}
process.loadEnvFile(envFile);
if (!process.env.DATABASE_URL) {
  console.error('Set DATABASE_URL in .env. See .env.example.');
  process.exit(1);
}

// Wrangler refuses to start without this folder. During development, Vite serves the web app instead.
mkdirSync(join(root, 'apps', 'web', 'dist'), { recursive: true });

const port = process.env.API_PORT ?? 3001;
const child = spawn(
  process.execPath,
  [
    join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
    'dev',
    'dev/worker.ts',
    '--local',
    '--ip=127.0.0.1',
    `--port=${port}`,
    // A file, because values passed as arguments would be visible in the process list.
    `--env-file=${envFile}`,
    ...process.argv.slice(2),
  ],
  {
    cwd: join(root, 'apps', 'api'),
    stdio: 'inherit',
    env: {
      ...process.env,
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: process.env.DATABASE_URL,
      WRANGLER_SEND_METRICS: 'false',
    },
  },
);
// Cloudflare runs the cleanup every minute, but its local runtime has no clock for that.
setInterval(() => void fetch(`http://127.0.0.1:${port}/storage/clean-up`).catch(() => undefined), 60_000);
child.on('exit', (code) => process.exit(code ?? 1));
