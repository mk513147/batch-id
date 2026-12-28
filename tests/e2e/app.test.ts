import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import sharp from 'sharp';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { afterAll, beforeAll, beforeEach, expect, it, onTestFailed } from 'vitest';
import { testDatabaseUrl } from '../../apps/api/tests/integration/test-database.ts';
import { listEntries, readEntry } from '../../apps/web/src/processing/zip.ts';
import { launchBrowser } from '../../scripts/browser.mjs';
import { ORIGIN, startSystem } from './system.ts';

const photoFile = (id: string) => join(import.meta.dirname, '../fixtures/dataset/images', `${id}.jpg`);
const PORTRAIT = photoFile('2c4657c4bdff9441');
const TWO_PEOPLE = photoFile('010d9a7f0d2e0622');
const PASSWORD = 'a long password';

let system: Awaited<ReturnType<typeof startSystem>>;
let browser: Browser;
let context: BrowserContext;
let page: Page;
const email = `e2e-${Date.now()}@example.com`;
let batchPath = '';
const db = new pg.Client({ connectionString: testDatabaseUrl() });
/** Failed scripts and anything the Content-Security-Policy blocked. */
const problems: string[] = [];

beforeAll(async () => {
  if (!existsSync(PORTRAIT)) throw new Error('Download the test photos first: npm run dataset:download');
  await db.connect();
  [system, browser] = await Promise.all([startSystem(), launchBrowser()]);
  context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1200, height: 900 } });
  context.on('weberror', (event) => problems.push(String(event.error())));
  context.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) problems.push(message.text());
  });
  page = await context.newPage();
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
  await signUp(page, email);
  await see('50 left');
  await see('Your batches appear here.');
});

const cropText = () => page.getByText(/^Original/).textContent();
let editedCrop: string | null = null;

it('prepares photos on this computer, without sending them', async () => {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') sent.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  await button('Add photos').click();
  await page.getByRole('heading', { name: 'Add photos' }).waitFor();
  batchPath = new URL(page.url()).pathname;
  await page.locator('input[type=file]').setInputFiles([PORTRAIT, TWO_PEOPLE]);
  await see(/2 added, 0 not added/);
  await page.locator('input[type=file]').setInputFiles(PORTRAIT);
  await see(/2 added, 1 not added/);
  await button('Prepare 2 photos').click();
  await page.getByRole('dialog', { name: 'Preparing your photos…' }).waitFor();
  await see('Keep this tab open until we finish.');
  await see('1 ready, 1 to check, 0 failed', 40_000);
  expect(sent).toEqual(['POST /api/batches']);
});

it('keeps a crop that was dragged and zoomed', async () => {
  await link(/^Edit 010d9a7f/).click();
  const stage = page.getByRole('application');
  await stage.scrollIntoViewIfNeeded();
  const before = await cropText();
  const box = (await stage.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 10, { steps: 3 });
  await page.mouse.up();
  await page.mouse.wheel(0, 100);
  await expect.poll(cropText).not.toBe(before);
  editedCrop = await cropText();
  await button('Done').click();
  await page.getByRole('heading', { name: 'Your photos' }).waitFor();
  await see('2 ready, 0 to check');
});

it('adjusts a photo in the grid without opening it', async () => {
  const photo = link(/^Edit 2c46/);
  const image = photo.locator('img');
  const place = () => image.getAttribute('style');
  await photo.scrollIntoViewIfNeeded();
  const before = await place();
  const box = (await photo.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 20, y - 5, { steps: 3 });
  await page.mouse.up();
  expect(new URL(page.url()).pathname).toBe(batchPath);
  const moved = await place();
  expect(moved).not.toBe(before);
  const tilt = page.getByLabel(/^Tilt 2c46/);
  const angle = async () => parseFloat((await tilt.getAttribute('aria-valuetext'))!);
  const level = await angle();
  await tilt.focus();
  for (let i = 0; i < 10; i++) await tilt.press('ArrowRight');
  expect(await angle()).toBeCloseTo(level + 1, 0);
  expect(await place()).not.toBe(moved);
  await button(/^Reset 2c46/).click();
  expect(await place()).toBe(before);
  await button(/^Leave 2c46/).click();
  await see('1 left out');
  await button(/^Bring 2c46/).click();
  expect(await place()).toBe(before);
});

it('replaces backgrounds on this computer while photos are checked', async () => {
  await page.getByText('Change the background: Original').click();
  await page.getByText('White', { exact: true }).click();
  await see(/Removing backgrounds: \d photos? left/);
  await expect.poll(() => page.locator('li img[src^="blob:"][style*="background"]').count(), { timeout: 50_000 }).toBe(2);
  expect(await page.getByRole('radio', { name: 'Blue', exact: true }).isDisabled()).toBe(true);
  // Only one of the two keeps the new background.
  await page.getByRole('radio', { name: /^Original background for 010d/ }).check({ force: true });
  await expect.poll(() => page.locator('li img[src^="blob:"][style*="background"]').count()).toBe(1);
  if (process.env.SCREENSHOTS) await page.screenshot({ path: `${process.env.SCREENSHOTS}/batch.png`, fullPage: true });
});

it('asks before unsaved photos are lost', async () => {
  await page.getByRole('link', { name: 'Plans', exact: true }).click();
  await button('Stay here').click();
  expect(new URL(page.url()).pathname).toBe(batchPath);
});

it('saves the finished photos in spite of a lost connection, and charges each once', async () => {
  await page.getByRole('checkbox', { name: /too few pixels/ }).check();
  await context.setOffline(true);
  await see('You are offline.');
  await button('Save 2 photos').click();
  await page.getByRole('dialog', { name: 'Saving your photos…' }).waitFor();
  // The first automatic retry comes after 2 seconds, still offline. The next one succeeds.
  await page.waitForTimeout(3_000);
  await context.setOffline(false);
  await see('2 photos ready to download.', 40_000);
  const account = await context.request.get(`${ORIGIN}/api/account`);
  expect(((await account.json()) as { data: { usage: object } }).data.usage).toMatchObject({ used: 2, reserved: 0, backgrounds: 1 });
});

it('downloads the finished photos, one by one and together', async () => {
  const save = async (name: string | RegExp) => {
    const [download] = await Promise.all([page.waitForEvent('download'), link(name).click()]);
    expect(await download.failure()).toBeNull();
    return { name: download.suggestedFilename(), path: await download.path() };
  };
  const zip = await save('Download 2 photos as a ZIP file');
  expect(zip.name).toBe('photos.zip');
  const photo = await save('Download 2c4657c4bdff9441.jpg');
  // Reads every pixel, so a damaged file fails.
  const describePhoto = async (content: Uint8Array) => {
    const { format, density } = await sharp(content).metadata();
    const { info } = await sharp(content, { failOn: 'warning' }).raw().toBuffer({ resolveWithObject: true });
    return `${format} ${info.width} ${info.height} ${density}`;
  };
  const archive = new Blob([readFileSync(zip.path)]);
  const contents: string[] = [];
  // Also verifies the checksums.
  for (const entry of await listEntries(archive)) contents.push(`${entry.path} ${await describePhoto(await readEntry(archive, entry))}`);
  expect(contents.toSorted()).toEqual(['010d9a7f0d2e0622.jpg jpeg 413 531 300', '2c4657c4bdff9441.jpg jpeg 413 531 300']);
  expect(await describePhoto(readFileSync(photo.path))).toBe('jpeg 413 531 300');
  const { data } = await sharp(photo.path).raw().toBuffer({ resolveWithObject: true });
  // The top left corner is white now.
  for (const value of data.subarray(0, 3)) expect(value).toBeGreaterThan(250);
});

it('opens a saved photo with its crop when the original is chosen again after a reload', async () => {
  await page.reload();
  await see('2 ready, 0 to check');
  await link(/^Edit 010d9a7f/).click();
  await see('Only the finished photo is stored.');
  await page.locator('input[type=file]').setInputFiles(TWO_PEOPLE);
  await expect.poll(cropText, { timeout: 40_000 }).toBe(editedCrop);
  await link('All photos').click();
  // Nothing has changed, so there is nothing to save.
  await see('2 photos ready to download.');
  await page.goto(`${ORIGIN}/batches`);
  await see('2 photos ready to download');
});

it("refuses another user's requests for the batch and its photos", async () => {
  const own = await context.request.get(`${ORIGIN}/api${batchPath}`);
  const { data } = (await own.json()) as { data: { photos: { id: string }[] } };
  const stranger = await browser.newContext();
  await signUp(await stranger.newPage(), `stranger-${Date.now()}@example.com`);
  const photo = `${batchPath}/photos/${data.photos[0]!.id}`;
  const headers = { Origin: ORIGIN };
  for (const path of [batchPath, `${batchPath}/download`, `${photo}/output`]) {
    expect((await context.request.get(`${ORIGIN}/api${path}`)).status(), path).toBe(200);
    expect((await stranger.request.get(`${ORIGIN}/api${path}`)).status(), path).toBe(404);
  }
  expect((await stranger.request.delete(`${ORIGIN}/api${batchPath}`, { headers })).status()).toBe(404);
  expect((await stranger.request.delete(`${ORIGIN}/api${photo}/output`, { headers })).status()).toBe(404);
  await stranger.close();
});

it('shows the admin page only to administrators', async () => {
  await page.goto(`${ORIGIN}/admin`);
  await see('This page is only for administrators.');
  expect((await context.request.get(`${ORIGIN}/api/admin/users`)).status()).toBe(403);
  await db.query('UPDATE app.users SET is_admin = true WHERE email = $1', [email]);
  await page.reload();
  await link('Admin').click();
  await page.getByLabel('Search by email').fill(email);
  await page.getByLabel(`Plan of ${email}`).selectOption('basic');
  await button('Change plan').click();
  await see(/2 of 1,?000 photos this month/);
  await button(`Record a payment of ${email}`).click();
  await button('Add 1 year').click();
  await button('Save').click();
  await see(/^Paid, 36[56] days left/);
  if (process.env.SCREENSHOTS) await page.screenshot({ path: `${process.env.SCREENSHOTS}/admin.png`, fullPage: true });
  await page.getByLabel(`Plan of ${email}`).selectOption('free');
  await button('Change plan').click();
  await see('2 of 50 photos this month');
});

it('lets administrators create accounts for others', async () => {
  const address = `added-${Date.now()}@example.com`;
  await button('Add a user').click();
  await page.getByLabel('Email address').fill(address);
  await button('Create account').click();
  const password = await page.getByText(/^(\w{4}-){3}\w{4}$/).innerText();
  const other = await browser.newContext();
  const guest = await other.newPage();
  await guest.goto(`${ORIGIN}/sign-in`);
  await guest.getByLabel('Email').fill(address);
  await guest.getByLabel('Password').fill(password);
  await guest.getByRole('button', { name: 'Sign in' }).click();
  await guest.getByText('50 left').waitFor();
  await other.close();
  await button('Done').click();
});

it('shows all plans on a laptop without scrolling', async () => {
  const laptop = await context.newPage();
  await laptop.setViewportSize({ width: 1366, height: 650 });
  await laptop.goto(`${ORIGIN}/plans`);
  await laptop.getByRole('heading', { name: 'Pro' }).waitFor();
  await laptop.getByRole('button', { name: 'Contact us to get Pro' }).waitFor();
  expect(await laptop.content()).not.toContain('help@example.com');
  await laptop.waitForTimeout(500);
  if (process.env.SCREENSHOTS) await laptop.screenshot({ path: `${process.env.SCREENSHOTS}/plans.png` });
  expect(await laptop.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
  await laptop.close();
});

it('fits a small phone', async () => {
  const phone = await context.newPage();
  await phone.setViewportSize({ width: 320, height: 640 });
  for (const path of ['/', '/privacy', '/dashboard', '/batches', '/plans', '/account', '/admin', batchPath]) {
    await phone.goto(ORIGIN + path);
    await phone.getByRole('heading').first().waitFor();
    await phone.waitForLoadState('networkidle');
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
  await phone.getByRole('link', { name: /^Edit 2c46/ }).click();
  await phone.locator('input[type=file]').setInputFiles(PORTRAIT);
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
  // Only the finished photos.
  expect(rows).toHaveLength(2);
  for (const { key } of rows) expect(await system.fileExists(key)).toBe(true);
  await page.goto(ORIGIN + batchPath);
  await button('Delete now').click();
  await button('Delete photos').click();
  await see('This batch was deleted', 40_000);
  for (const { key } of rows) expect(await system.fileExists(key)).toBe(false);
  const left = await db.query('SELECT 1 FROM app.images WHERE batch_id = $1', [batchId]);
  expect(left.rows).toEqual([]);
  await link('All batches').click();
  await see(/^Deleted /);
});

it('signs in with Google, without a new free allowance in the same browser', async () => {
  await button('Sign out').click();
  await page.waitForURL(`${ORIGIN}/`);
  system.supabase.chooseGoogleAccount(undefined);
  await page.goto(`${ORIGIN}/plans`);
  await button('Continue with Google').click();
  await see('Signing in with Google was cancelled');
  system.supabase.chooseGoogleAccount(`google-${Date.now()}@example.com`);
  await link('Back to sign in').click();
  await button('Continue with Google').click();
  await see('48 left');
  await see('2 more used by other Free accounts in this browser.');
  await link('Account').click();
  await page.getByRole('heading', { name: 'Cookies' }).waitFor();
  expect(await page.getByRole('heading', { name: 'Change password' }).count()).toBe(0);
});

it('caused no script errors and logged nothing private', () => {
  expect(problems).toEqual([]);
  const logs = system.logs();
  expect(logs).not.toMatch(/"level":(50|60)/);
  expect(logs).not.toMatch(/2c4657c4bdff9441|X-Photo-Details|example\.com|leftEye|centreX/);
});
