/** The web app's photo processing in a real browser. See docs/TESTING.md. */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Crop } from '@batch-id/contracts';
import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Analysis } from '../../apps/web/src/processing/analysis.ts';
import { python } from '../e2e/system.ts';
import { launch, serve, work } from './browser.ts';

const name = process.env.BROWSER ?? 'chrome';
if (!existsSync(join(work, 'python.json'))) throw new Error('Record the expected results first: npm run test:processing:record');
const read = (file: string) => JSON.parse(readFileSync(join(work, file), 'utf8'));
const expected = read('python.json') as {
  /** By file. All photos of the accuracy tests; those of the dataset itself have an ID. */
  photos: Record<string, Analysis & { id?: string }>;
  areas: { file: string; area: Crop; result: Analysis }[];
  finals: { file: string; crop: Crop; final: string }[];
};

let server: Awaited<ReturnType<typeof serve>>;
let browser: Browser;
let page: Page;
const elsewhere: string[] = [];
let requests = 0;

beforeAll(async () => {
  server = await serve(name);
  browser = await launch(name);
  page = await browser.newPage();
  page.context().on('request', (request) => {
    const url = request.url();
    requests++;
    if (!url.startsWith(server.url) && !url.startsWith('blob:')) elsewhere.push(url);
  });
  await page.goto(server.url);
  await page.waitForFunction(() => window.page);
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const middleOf = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1]!;
/** Distance between two crops, as a share of the height. */
const distance = (a: Crop, b: Crop) =>
  Math.max(Math.hypot(a.centreX - b.centreX, a.centreY - b.centreY), Math.abs(a.height - b.height)) / a.height;

it('is as accurate as the image worker', async () => {
  const files = Object.keys(expected.photos);
  const results = await page.evaluate((files) => window.page.analyseAll(files), files);
  writeFileSync(join(work, `${name}.json`), JSON.stringify(results));

  const dataset = files.filter((file) => expected.photos[file]!.id);
  const same = dataset.filter((file) => {
    const [a, b] = [expected.photos[file]!, results[file]!];
    return a.faceCount === b.faceCount && a.flags.join() === b.flags.join();
  });
  const distances = dataset
    .filter((file) => expected.photos[file]!.face && results[file]!.face)
    .map((file) => distance(expected.photos[file]!.crop, results[file]!.crop));
  console.log(
    `${name} ${browser.version()}: same faces and flags in ${same.length} of ${dataset.length} photos.`,
    `Crops differ by ${(middleOf(distances) * 100).toFixed(2)}% of their height, at most ${(Math.max(...distances) * 100).toFixed(2)}%`,
  );
  expect(dataset).toHaveLength(120);
  expect(same.length).toBeGreaterThanOrEqual(117);
  expect(Math.max(...distances)).toBeLessThan(0.03);

  // The worker's own accuracy tests, with these results in place of its own.
  const suite = spawnSync(python, [join(import.meta.dirname, 'suite.py'), 'replay', name], { encoding: 'utf8' });
  expect(suite.status, suite.stdout + suite.stderr).toBe(0);
  expect(suite.stdout).toContain('9 passed');
}, 240_000);

it('finds the face in an area chosen by the user', async () => {
  expect(expected.areas.length).toBeGreaterThan(5);
  for (const { file, area, result } of expected.areas) {
    const found = await page.evaluate(([file, area]) => window.page.analyse(file, area), [file, area] as const);
    expect(found.faceCount, file).toBe(result.faceCount);
    expect(distance(result.crop, found.crop), file).toBeLessThan(0.05);
  }
});

it('makes the same final photos as the image worker', async () => {
  const differences: number[] = [];
  for (const { file, crop, final } of expected.finals) {
    const photo = await page.evaluate(([file, crop, final]) => window.page.render(file, crop, {}, final), [file, crop, final] as const);
    expect(photo).toMatchObject({ type: 'image/png', width: 413, height: 531 });
    differences.push(photo.difference!);
  }
  console.log(`${name}: mean difference of final photos ${middleOf(differences).toFixed(2)} of 255, at most ${Math.max(...differences).toFixed(2)}`);
  expect(middleOf(differences)).toBeLessThan(1);
  // One photo has a camera's colour profile, which is converted here and kept by the worker.
  expect(Math.max(...differences)).toBeLessThan(3);
});

it('writes the resolution into final photos', async () => {
  const { file, crop } = expected.finals[0]!;
  const render = (format: 'jpeg' | 'png') =>
    page.evaluate(([file, crop, format]) => window.page.render(file, crop, { format, dpi: 300 }), [file, crop, format] as const);
  const jpeg = await render('jpeg');
  expect(jpeg.type).toBe('image/jpeg');
  // JFIF header: units (1 is inches), then the resolution across and down.
  expect(jpeg.start.slice(6, 18)).toEqual([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 1, 44, 1, 44]);
  const png = Buffer.from((await render('png')).start);
  const at = png.indexOf('pHYs');
  expect([png.readUInt32BE(at + 4), png.readUInt32BE(at + 8), png[at + 12]]).toEqual([11811, 11811, 1]);
});

it('reads every accepted kind of photo, and refuses damaged ones', async () => {
  const kinds = ['png.png', 'webp.webp', 'grey.jpg', 'cmyk.jpg', 'transparent.png', 'sixteen-bit.png', 'sideways.jpg'];
  const upright = await page.evaluate(() => window.page.analyse('samples/png.png'));
  for (const kind of kinds) {
    const found = await page.evaluate((file) => window.page.analyse(file), `samples/${kind}`);
    expect(found.faceCount, kind).toBe(1);
    expect([found.width, found.height], kind).toEqual([upright.width, upright.height]);
    expect(distance(upright.crop, found.crop), kind).toBeLessThan(0.05);
    expect(found.preview.type).toBe('image/jpeg');
    expect(Math.max(found.preview.width, found.preview.height)).toBeLessThanOrEqual(1280);
  }
  for (const file of ['damaged.jpg', 'text.jpg']) {
    expect(await page.evaluate((file) => window.page.problemWith(file), `samples/${file}`), file).toBe('unreadable');
  }
  expect(await page.evaluate(() => window.page.problemWith('samples/huge.png'))).toBe('too_many_pixels');
});

it('makes transparent areas white', async () => {
  const crop = { centreX: 100, centreY: 128, width: 200, height: 257, angle: 0 };
  for (const angle of [0, 3]) {
    const photo = await page.evaluate((crop) => window.page.render('samples/clear.png', crop), { ...crop, centreX: 200, centreY: 200, angle });
    expect(photo.corner).toEqual([255, 255, 255]);
  }
});

it('processes photos from a ZIP file', async () => {
  const { faces, rejected } = await page.evaluate(() => window.page.archive('samples/photos.zip'));
  expect(faces).toHaveLength(3);
  expect(faces.every(({ faceCount }) => faceCount === 1)).toBe(true);
  expect(rejected).toEqual([{ name: 'notes.txt', reason: 'unsupported_type' }]);
});

it('processes a 48-megapixel photo', async () => {
  const { width, height, faceCount, crop } = await page.evaluate(() => window.page.analyse('samples/48mp.jpg'));
  expect(width * height).toBeGreaterThan(47e6);
  expect(faceCount).toBe(1);
  const photo = await page.evaluate((crop) => window.page.render('samples/48mp.jpg', crop), crop);
  expect(photo).toMatchObject({ width: 413, height: 531 });
});

it('contacts no other servers', () => {
  expect(requests).toBeGreaterThan(200);
  expect(elsewhere).toEqual([]);
});
