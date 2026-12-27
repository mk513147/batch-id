// Copies the live database to this computer, without anything about photos. See "Backups" in docs/DEVELOPMENT_GUIDE.md.
// With --scheduled, as Windows runs it, it tries again after failures and shows a message if backups stay away.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** The privacy policy names this time. Change both together. */
const KEEP_DAYS = 30;
const WARN_AFTER_DAYS = 3;
const DAY_MS = 86_400_000;
/** Supabase's servers add this setting to every column. Other PostgreSQL servers refuse it, and it is not ours. */
const SERVER_SETTING = /^ALTER TABLE ONLY \S+ ALTER COLUMN \S+ SET \(pg_attver=\d+\);\r?\n/gm;

const root = join(import.meta.dirname, '..');
const folder = join(homedir(), 'Documents', 'Batch ID backups');
const scheduled = process.argv.includes('--scheduled');

function findTools() {
  const base = 'C:/Program Files/PostgreSQL';
  const versions = existsSync(base) ? readdirSync(base).filter((name) => existsSync(join(base, name, 'bin/pg_dump.exe'))) : [];
  const newest = versions.sort((a, b) => Number(b) - Number(a))[0];
  if (!newest) throw new Error('PostgreSQL is not installed on this computer.');
  return join(base, newest, 'bin');
}

/** Finished backups with the time they were made, oldest first. Other files in the folder are never touched. */
function listBackups() {
  return readdirSync(folder)
    .map((name) => ({ name, parts: /^(\d{4}-\d\d-\d\d) (\d\d)-(\d\d)-(\d\d)$/.exec(name) }))
    .filter(({ parts }) => parts)
    .map(({ name, parts: [, date, h, m, s] }) => ({ name, time: new Date(`${date}T${h}:${m}:${s}Z`).getTime() }))
    .sort((a, b) => a.time - b.time);
}

function backUp() {
  process.loadEnvFile(join(root, '.env.production'));
  const tools = findTools();
  const url = new URL(process.env.DATABASE_URL);
  const env = {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port,
    PGUSER: decodeURIComponent(url.username),
    // In the environment, because other programs can read a command line.
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1),
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: join(root, 'db', 'supabase-ca.crt'),
    PGCONNECT_TIMEOUT: '30',
  };
  // --no-password: it must fail, not wait for an answer in a window that nobody sees.
  const dump = (file, ...args) => {
    const options = { env, encoding: 'utf8', windowsHide: true, timeout: 600_000 };
    const { status, stderr, error } = spawnSync(join(tools, 'pg_dump.exe'), ['--no-password', '--encoding=UTF8', `--file=${file}`, ...args], options);
    if (status !== 0) throw new Error(`pg_dump failed: ${(error?.message ?? stderr).trim()}`);
    const sql = readFileSync(file, 'utf8');
    if (!sql.includes('\n-- PostgreSQL database dump complete\n')) throw new Error(`${file} is not complete.`);
    writeFileSync(file, sql.replace(SERVER_SETTING, ''));
  };

  const name = new Date().toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-');
  // Gets its real name only when it is complete.
  const unfinished = join(folder, 'unfinished');
  rmSync(unfinished, { recursive: true, force: true });
  mkdirSync(unfinished);
  // File names and checksums of photos must be gone when a batch is deleted, so they are not copied.
  const photoTables = ['images', 'stored_objects', 'quota_reservations'].map((table) => `--exclude-table-data=app.${table}`);
  dump(join(unfinished, 'app.sql'), '--no-owner', '--no-privileges', '--schema=app', ...photoTables);
  // Supabase creates these tables in every project, so only their rows are needed.
  dump(join(unfinished, 'accounts.sql'), '--data-only', '--table=auth.users', '--table=auth.identities');
  renameSync(unfinished, join(folder, name));

  for (const old of listBackups()) {
    if (old.time < Date.now() - KEEP_DAYS * DAY_MS) rmSync(join(folder, old.name), { recursive: true });
  }
  return join(folder, name);
}

function note(text) {
  console.log(text);
  appendFileSync(join(folder, 'backup.log'), `${new Date().toISOString()} ${text}\n`);
}

function showWarning() {
  const text = `Batch ID has had no backup for ${WARN_AFTER_DAYS} days or more. The reason is in backup.log in the folder: ${folder}`;
  const command = "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:WARNING_TEXT, 'Batch ID backup', 'OK', 'Warning')";
  spawnSync('powershell.exe', ['-NoProfile', '-Command', command], { env: { ...process.env, WARNING_TEXT: text }, windowsHide: true });
}

mkdirSync(folder, { recursive: true });
const waits = scheduled ? [5, 30] : [];
for (;;) {
  try {
    note(`Saved: ${backUp()}`);
    break;
  } catch (error) {
    note(`Failed: ${error.message}`);
    const minutes = waits.shift();
    if (minutes === undefined) {
      process.exitCode = 1;
      const newest = listBackups().at(-1);
      if (scheduled && (!newest || newest.time < Date.now() - WARN_AFTER_DAYS * DAY_MS)) showWarning();
      break;
    }
    await sleep(minutes * 60_000);
  }
}
