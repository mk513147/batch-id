// Runs the Python worker's commands from npm on Windows, macOS and Linux.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const PYTHON_VERSION = '3.13';
const windows = process.platform === 'win32';
const workerDir = join(import.meta.dirname, '..', 'services', 'worker');
const venvPython = join(workerDir, '.venv', ...(windows ? ['Scripts', 'python.exe'] : ['bin', 'python']));

function run(command, args) {
  const env = { ...process.env, PYTHONPATH: join(workerDir, 'src'), PYTHONUTF8: '1' };
  const result = spawnSync(command, args, { cwd: workerDir, env, stdio: 'inherit' });
  if (result.error) {
    console.error(`Could not run ${command}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const [action, ...args] = process.argv.slice(2);

if (action === 'setup') {
  if (!existsSync(venvPython)) {
    if (windows) run('py', [`-${PYTHON_VERSION}`, '-m', 'venv', '.venv']);
    else run(`python${PYTHON_VERSION}`, ['-m', 'venv', '.venv']);
  }
  run(venvPython, ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', 'requirements-dev.txt']);
  run(venvPython, ['-m', 'batchid_worker', 'download-models']);
} else if (action === 'run' || action === 'test') {
  if (!existsSync(venvPython)) {
    console.error('The Python environment is missing. Run: npm run worker:setup');
    process.exit(1);
  }
  run(venvPython, ['-m', action === 'test' ? 'pytest' : 'batchid_worker', ...args]);
} else if (action === 'dataset') {
  run(venvPython, [join(import.meta.dirname, 'dataset', 'download_images.py')]);
} else if (action === 'record') {
  run(venvPython, [join(import.meta.dirname, '..', 'tests', 'processing', 'suite.py'), 'record']);
} else {
  console.error('Usage: node scripts/worker.mjs setup | test | dataset | record | run <command>');
  process.exit(2);
}
