import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeSupabase } from '../../apps/api/tests/support/fake-supabase.ts';
import { testDatabaseUrl } from '../../apps/api/tests/integration/test-database.ts';

const root = join(import.meta.dirname, '..', '..');
const windows = process.platform === 'win32';
const PORT = 3101;
export const ORIGIN = `http://localhost:${PORT}`;
export const python = join(root, 'services/worker/.venv', windows ? 'Scripts/python.exe' : 'bin/python');

/** Also ends the processes it has started: the Workers runtime is one of them. */
async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || !child.pid) return;
  const ended = new Promise((resolve) => child.once('exit', resolve));
  try {
    if (windows) execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid);
  } catch {
    // Reports a failure if one of them has just ended by itself. If any is still running, the next line waits.
  }
  await ended;
}

/**
 * The whole application as it would run in production: the built web app and the API in the Workers
 * runtime, the image worker, and a test database. Only Supabase is replaced by a stand-in.
 */
export async function startSystem() {
  if (!existsSync(join(root, 'apps/web/dist/sw.js'))) throw new Error('Build the web app first: npm run build');
  const folder = mkdtempSync(join(tmpdir(), 'batch-id-e2e-'));
  const supabase = await startFakeSupabase();
  const settings = {
    APP_ENV: 'development',
    DATABASE_URL: testDatabaseUrl(),
    WEB_ORIGIN: ORIGIN,
    SUPABASE_URL: supabase.url,
    SUPABASE_SECRET_KEY: 'sb_secret_test',
    STORAGE_ENDPOINT: `http://127.0.0.1:${PORT}/storage`,
    STORAGE_BUCKET: 'batch-id-photos',
    STORAGE_ACCESS_KEY_ID: 'local-development',
    STORAGE_SECRET_ACCESS_KEY: 'local-development',
    LOG_LEVEL: 'info',
  };
  const envFile = join(folder, 'env');
  writeFileSync(envFile, Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(''));

  let logs = '';
  const start = (command: string, args: string[], cwd: string, env: Record<string, string>) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, detached: !windows });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => (logs += chunk));
    return child;
  };
  const api = start(process.execPath, ['scripts/api-dev.mjs', `--persist-to=${join(folder, 'storage')}`], root, {
    // Also here, because values from the developer's own .env would otherwise win over the file.
    ...settings,
    BATCHID_ENV_FILE: envFile,
    API_PORT: String(PORT),
  });
  let worker: ChildProcess | undefined;
  const close = async () => {
    await Promise.all([api, worker].map((child) => child && stop(child)));
    supabase.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  };
  try {
    const deadline = Date.now() + 60_000;
    while (!(await fetch(`${ORIGIN}/api/health/ready`).then((reply) => reply.ok, () => false))) {
      if (Date.now() > deadline || api.exitCode !== null) throw new Error(`The API did not start.\n${logs}`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    worker = start(python, ['-m', 'batchid_worker', 'run'], join(root, 'services/worker'), {
      ...settings,
      PYTHONPATH: 'src',
      PYTHONUTF8: '1',
    });
  } catch (error) {
    await close();
    throw error;
  }
  /** Asks the simulated bucket, not the application, whether a file still exists. */
  const fileExists = async (key: string) => {
    const authorization = `Credential=${settings.STORAGE_ACCESS_KEY_ID}/`;
    const reply = await fetch(`${settings.STORAGE_ENDPOINT}/${settings.STORAGE_BUCKET}/${key}`, { headers: { authorization } });
    await reply.arrayBuffer();
    return reply.ok;
  };
  return { supabase, close, logs: () => logs, fileExists };
}
