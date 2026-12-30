/** Replacing backgrounds in a real browser, with the real models. See docs/TESTING.md. */
import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { isClear } from '../../apps/web/src/processing/background-remover.ts';
import { launch, serve } from './browser.ts';
import { dataset } from './photos.ts';

const name = process.env.BROWSER ?? 'chrome';
// White hair on white, and long dark hair on yellow and red.
const [PALE, COLOURFUL] = ['7114f394ca668e0d.jpg', 'bcbf9efe5bcfcacc.jpg'];
// A blurred picture of a man.
const BLURRED = '4add9ec03810bc62.jpg';
let server: Awaited<ReturnType<typeof serve>>;
let browser: Browser;
let page: Page;
const elsewhere: string[] = [];

beforeAll(async () => {
  // Its own folder, because the other file builds the same page.
  server = await serve(`${name}-background`);
  browser = await launch(name);
  page = await browser.newPage();
  page.context().on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(server.url) && !url.startsWith('blob:')) elsewhere.push(url);
  });
  await page.goto(server.url);
  await page.waitForFunction(() => window.page);
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const replace = (path: string, model: 'small' | 'large', colour: string) =>
  page.evaluate(([path, model, colour]) => window.page.replace(path, model, colour), [path, model, colour] as const);

it.each([
  [PALE, 'small'],
  [COLOURFUL, 'small'],
  [BLURRED, 'small'],
  [COLOURFUL, 'large'],
  [BLURRED, 'large'],
] as const)('replaces the background of %s with the %s model, and never changes the face', async (path, model) => {
  const result = await replace(path, model, '#3f7fd6');
  console.log(`  ${path} ${model}: ${JSON.stringify(result)}`);
  expect(result.severalCores).toBe(true);
  expect(result.size).toEqual([413, 531]);
  for (const corner of result.corners) {
    [0x3f, 0x7f, 0xd6, 255].forEach((value, i) => expect(Math.abs(corner[i]! - value)).toBeLessThanOrEqual(3));
  }
  expect(result.clear).toBe(true);
  expect(result.sameFace).toBe(1);
  expect(result.person).toBeGreaterThan(0.35);
  expect(result.person).toBeLessThan(0.9);
});

it('notices when there is no person where the face should be', async () => {
  const corner = { x: 0.08, y: 0.06, radiusX: 0.05, radiusY: 0.04 };
  const faceKept = await page.evaluate(([path, face]) => window.page.faceKept(path, face), [PALE, corner] as const);
  console.log(`  face kept: ${faceKept}`);
  expect(isClear(faceKept)).toBe(false);
});

it.each([[531, 413], [450, 450]])('also cuts out crops of %d by %d pixels', async (width, height) => {
  const result = await page.evaluate(([path, width, height]) => window.page.replace(path, 'small', '#3f7fd6', { width, height }), [COLOURFUL, width, height] as const);
  expect(result.size).toEqual([width, height]);
  for (const corner of result.corners) {
    [0x3f, 0x7f, 0xd6, 255].forEach((value, i) => expect(Math.abs(corner[i]! - value)).toBeLessThanOrEqual(3));
  }
  expect(result.clear).toBe(true);
  expect(result.sameFace).toBe(1);
});

it('does not warn about good cutouts', async () => {
  // Checked by eye: hats, long hair, dark skin, side light and a covered mouth.
  const good = dataset.filter(({ id, category }) => category === 'portrait' && `${id}.jpg` !== BLURRED).slice(1, 9);
  const scores: number[] = [];
  for (const { id } of good) scores.push((await replace(`${id}.jpg`, 'small', '#ffffff')).faceKept);
  console.log(`  face kept: ${scores.map((score) => score.toFixed(3)).join(', ')}`);
  expect(scores.every(isClear)).toBe(true);
});

it('makes transparent photos', async () => {
  const { corners } = await replace(COLOURFUL, 'small', 'transparent');
  for (const corner of corners) expect(corner[3]).toBeLessThanOrEqual(3);
});

it('sends nothing to other websites', () => {
  expect(elsewhere).toEqual([]);
});
