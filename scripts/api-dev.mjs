// Runs the API in the local Workers runtime, configured from the root .env file.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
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

const child = spawn(
  process.execPath,
  [
    join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
    'dev',
    'dev/worker.ts',
    '--local',
    '--ip=127.0.0.1',
    '--port=3001',
    // A file, because values passed as arguments would be visible in the process list.
    `--env-file=${envFile}`,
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
child.on('exit', (code) => process.exit(code ?? 1));
