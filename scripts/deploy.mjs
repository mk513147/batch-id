// Puts the current code online: first the API, then the website. See "Deploy" in docs/DEVELOPMENT_GUIDE.md.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

/** What the API reads. The other values, such as the database password, stay on this computer. */
const NAMES = ['WEB_ORIGIN', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'EMAIL_ENABLED', 'CONTACT_URL', 'OPERATOR_NAME'];
const REQUIRED = ['WEB_ORIGIN', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY'];

const root = join(import.meta.dirname, '..');
const values = parseEnv(readFileSync(join(root, '.env.production'), 'utf8'));
const missing = REQUIRED.filter((name) => !values[name]);
if (missing.length > 0) {
  console.error(`Fill in ${missing.join(', ')} in .env.production.`);
  process.exit(1);
}

function run(folder, script, ...args) {
  const { status } = spawnSync(process.execPath, [join(root, 'node_modules', script), ...args], {
    cwd: join(root, folder),
    stdio: 'inherit',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  if (status !== 0) throw new Error(`This step failed: ${script} ${args[0]}`);
}

const temporary = mkdtempSync(join(tmpdir(), 'batch-id-deploy-'));
try {
  const settings = join(temporary, 'settings.json');
  const entries = NAMES.filter((name) => values[name]).map((name) => [name, values[name]]);
  writeFileSync(settings, JSON.stringify({ APP_ENV: 'production', ...Object.fromEntries(entries) }));
  run('apps/web', 'vite/bin/vite.js', 'build');
  run('apps/api', 'wrangler/bin/wrangler.js', 'deploy', `--secrets-file=${settings}`);
  run('apps/web', 'wrangler/bin/wrangler.js', 'pages', 'deploy', '--branch=main', '--commit-dirty=true');
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
console.log(`Online: ${values.WEB_ORIGIN}`);
