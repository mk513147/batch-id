import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, expect, it, onTestFailed } from 'vitest';
import { testDatabaseUrl } from '../../apps/api/tests/integration/test-database.ts';
import { launchBrowser } from '../../scripts/browser.mjs';
import { ORIGIN, python, startSystem } from './system.ts';

const photoFile = (id: string) => join(import.meta.dirname, '../fixtures/dataset/images', `${id}.jpg`);
const PORTRAIT = photoFile('2c4657c4bdff9441');
const TWO_PEOPLE = photoFile('010d9a7f0d2e0622');
const PASSWORD = 'a long password';

let system: Awaited<ReturnType<typeof startSystem>>;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let batchPath = '';
const db = new pg.Client({ connectionString: testDatabaseUrl() });
/** Failed scripts and anything the Content-Security-Policy blocked. */
const problems: string[] = [];

beforeAll(async () => {
  if (!existsSync(PORTRAIT)) throw new Error('Download the test photos first: npm run dataset:download');
  await db.connect();
  // The image worker takes the oldest job, so jobs left by other suites would run first.
  await db.query('DELETE FROM app.processing_jobs');
  [system, browser] = await Promise.all([startSystem(), launchBrowser()]);
  context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  context.on('weberror', (event) => problems.push(String(event.error())));
  context.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) problems.push(message.text());
  });
  page = await context.newPage();
  page.on('dialog', (dialog) => void dialog.accept());
});
afterAll(async () => {
  await browser?.close();
  await system?.close();
  await db.end();
});

const button = (name: string | RegExp) => page.getByRole('button', { name });
const link = (name: string | RegExp) => page.getByRole('link', { name });
const see = (text: string | RegExp, timeout = 20_000) => page.getByText(text).first().waitFor({ timeout });

async function signUp(target: Page, email: string) {
  await target.goto(`${ORIGIN}/sign-up`);
  await target.getByLabel('Email').fill(email);
  await target.getByLabel('Password').fill(PASSWORD);
  await target.getByRole('button', { name: 'Create account' }).click();
  await target.getByText('Check your email').first().waitFor();
  await target.goto(system.supabase.emails.findLast((message) => message.to === email)!.link);
  await target.getByRole('heading', { name: 'Dashboard' }).waitFor();
}

/** Shows what the user and the system saw. Test accounts only, so nothing private is printed. */
beforeEach(() => {
  onTestFailed(async () => {
    const text = await page.locator('body').innerText({ timeout: 2_000 }).catch(() => '(no page)');
    console.error(`Page ${page.url()}\n${text}\n\nLast log lines:\n${system.logs().split('\n').slice(-15).join('\n')}`);
  });
});

it('creates an account', async () => {
  await signUp(page, `e2e-${Date.now()}@example.com`);
  await see('50 left');
  await see('Batches you upload appear here.');
});

it('recovers an upload after losing the connection, and charges it once', async () => {
  await button('Upload photos').click();
  await page.getByRole('heading', { name: 'Upload photos' }).waitFor();
  batchPath = new URL(page.url()).pathname;
  await context.setOffline(true);
  await see('You are offline.');
  await page.locator('input[type=file]').setInputFiles(PORTRAIT);
  // The first automatic retry comes after 2 seconds, still offline. The next one succeeds.
  await page.waitForTimeout(3_000);
  await context.setOffline(false);
  await see(/1 accepted, 0 rejected/);
  await page.locator('input[type=file]').setInputFiles([PORTRAIT, TWO_PEOPLE]);
  await see(/2 accepted, 1 rejected/);
});

it('keeps processing after the page is closed', async () => {
  await button('Process photos').click();
  await see(/of 2 processed|to check/);
  await page.goto('about:blank');
  await page.goto(`${ORIGIN}/batches`);
  await link(/^2 photos/).click();
  await see('1 ready, 1 to check, 0 failed', 40_000);
});

it('saves a crop that was dragged and zoomed', async () => {
  await link('Edit two people.jpg').or(link(/^Edit 010d9a7f/)).click();
  const stage = page.getByRole('application');
  await stage.scrollIntoViewIfNeeded();
  const cropText = () => page.getByText(/^Original/).textContent();
  const before = await cropText();
  const box = (await stage.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 10, { steps: 3 });
  await page.mouse.up();
  await page.mouse.wheel(0, 100);
  await expect.poll(cropText).not.toBe(before);
  const edited = await cropText();
  await button(/^Save/).click();
  await page.getByRole('heading', { name: 'Your photos' }).waitFor();
  await see('2 ready, 0 to check');
  await link(/^Edit 010d9a7f/).click();
  await expect.poll(cropText).toBe(edited);
  await link('All photos').click();
});

it('makes the final photos and downloads them, one by one and together', async () => {
  await page.getByRole('checkbox', { name: /too few pixels/ }).check();
  await button('Make 2 photos').click();
  await see('2 photos ready to download.');
  const save = async (name: string | RegExp) => {
    const [download] = await Promise.all([page.waitForEvent('download'), link(name).click()]);
    expect(await download.failure()).toBeNull();
    return { name: download.suggestedFilename(), path: await download.path() };
  };
  const zip = await save('Download 2 photos as a ZIP file');
  expect(zip.name).toBe('photos.zip');
  // Checks every checksum, then the size and DPI of each photo.
  const check = `
import sys, zipfile
from PIL import Image
archive = zipfile.ZipFile(sys.argv[1])
assert archive.testzip() is None
for name in archive.namelist():
    image = Image.open(archive.open(name)); image.load()
    print(name, *image.size, round(image.info["dpi"][0]))
image = Image.open(sys.argv[2]); image.load(); print(*image.size)`;
  const photo = await save('Download 2c4657c4bdff9441.jpg');
  const report = execFileSync(python, ['-I', '-c', check, zip.path, photo.path], { encoding: 'utf8' });
  expect(report.trim().split(/\r?\n/).toSorted()).toEqual([
    '010d9a7f0d2e0622.jpg 413 531 300',
    '2c4657c4bdff9441.jpg 413 531 300',
    '413 531',
  ]);
});

it("refuses another user's requests for the batch and its photos", async () => {
  const own = await context.request.get(`${ORIGIN}/api${batchPath}`);
  const { data } = (await own.json()) as { data: { photos: { id: string }[] } };
  const stranger = await browser.newContext();
  await signUp(await stranger.newPage(), `stranger-${Date.now()}@example.com`);
  const photo = `${batchPath}/photos/${data.photos[0]!.id}`;
  const headers = { Origin: ORIGIN };
  for (const path of [batchPath, `${batchPath}/download`, `${photo}/preview`, `${photo}/output`]) {
    expect((await context.request.get(`${ORIGIN}/api${path}`)).status(), path).toBe(200);
    expect((await stranger.request.get(`${ORIGIN}/api${path}`)).status(), path).toBe(404);
  }
  expect((await stranger.request.delete(`${ORIGIN}/api${batchPath}`, { headers })).status()).toBe(404);
  expect((await stranger.request.put(`${ORIGIN}/api${photo}/skipped`, { headers, data: { skipped: true } })).status()).toBe(404);
  await stranger.close();
});

it('fits a small phone', async () => {
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 320, height: 640 });
  for (const path of ['/', '/dashboard', '/batches', '/plans', '/account', batchPath]) {
    await phone.goto(ORIGIN + path);
    await phone.getByRole('heading').first().waitFor();
    await phone.waitForLoadState('networkidle');
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
  await phone.getByRole('link', { name: /^Edit 2c46/ }).click();
  await phone.getByRole('application').waitFor();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await phone.close();
});

it('can be installed, opens offline and keeps no private data', async () => {
  const session = await context.newCDPSession(page);
  // Test browsers are always private windows, where nothing can be installed. No other reason may remain.
  const { installabilityErrors } = await session.send('Page.getInstallabilityErrors');
  expect(installabilityErrors.map((error) => error.errorId)).toEqual(['in-incognito']);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  const cached = await page.evaluate(async () => {
    const names = await caches.keys();
    const requests = await Promise.all(names.map(async (name) => (await caches.open(name)).keys()));
    return requests.flat().map((request) => new URL(request.url).pathname);
  });
  expect(cached).toContain('/index.html');
  expect(cached.filter((path) => !/^\/(index\.html|manifest\.webmanifest|assets\/|icons\/)/.test(path))).toEqual([]);
  await context.setOffline(true);
  await page.goto(`${ORIGIN}/dashboard`);
  await see('Could not reach the service.');
  await context.setOffline(false);
  await button('Try again').click();
  await see('48 left');
});

it('deletes every file before it says so', async () => {
  const batchId = batchPath.split('/').at(-1);
  const { rows } = await db.query<{ key: string }>(
    'SELECT storage_key AS key FROM app.stored_objects WHERE batch_id = $1 AND deleted_at IS NULL',
    [batchId],
  );
  // For each photo: the original, a preview and a final photo.
  expect(rows).toHaveLength(6);
  for (const { key } of rows) expect(await system.fileExists(key)).toBe(true);
  await page.goto(ORIGIN + batchPath);
  await button('Delete now').click();
  await see('This batch was deleted', 40_000);
  for (const { key } of rows) expect(await system.fileExists(key)).toBe(false);
  const left = await db.query('SELECT 1 FROM app.images WHERE batch_id = $1', [batchId]);
  expect(left.rows).toEqual([]);
  await link('All batches').click();
  await see(/^Deleted /);
});

it('caused no script errors and logged nothing private', () => {
  expect(problems).toEqual([]);
  const logs = system.logs();
  expect(logs).not.toMatch(/"level":(50|60)/);
  expect(logs).not.toMatch(/2c4657c4bdff9441|example\.com|leftEye|centreX/);
});
