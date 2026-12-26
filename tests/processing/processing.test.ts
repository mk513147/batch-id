/** The web app's photo processing in a real browser. See docs/TESTING.md. */
import type { Crop } from '@batch-id/contracts';
import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Analysis } from '../../apps/web/src/processing/analysis.ts';
import { launch, serve } from './browser.ts';
import {
  blurred,
  bright,
  dark,
  dataset,
  expected,
  eyesOf,
  kinds,
  largePortraits,
  rotated,
  ROTATIONS,
  small,
  type DatasetPhoto,
} from './photos.ts';

const name = process.env.BROWSER ?? 'chrome';
let server: Awaited<ReturnType<typeof serve>>;
let browser: Browser;
let page: Page;
/** What the browser found in the photos of the dataset and their changed copies. */
let results: Record<string, Analysis>;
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
  const files = [...dataset.map(({ id }) => `${id}.jpg`), ...[...rotated, blurred, dark, bright, small].flatMap((copies) => Object.values(copies))];
  results = await page.evaluate((files) => window.page.analyseAll(files), files);
  console.log(`${name} ${browser.version()}`);
}, 240_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const resultOf = ({ id }: { id: string }) => results[`${id}.jpg`]!;
const of = (...categories: DatasetPhoto['category'][]) => dataset.filter(({ category }) => categories.includes(category));
const found = (photos: DatasetPhoto[]) => photos.filter((photo) => resultOf(photo).faceCount > 0).length;
const hasFlag = (photo: DatasetPhoto, ...flags: string[]) => resultOf(photo).flags.some((flag) => flags.includes(flag));
/** Portraits without doubts. Small mistakes in these would reach the user unannounced. */
const undoubted = () => of('portrait').filter((photo) => !hasFlag(photo, 'no_face', 'multiple_faces', 'low_confidence', 'turned_away', 'blurry'));

const report = (what: string, value: unknown) => console.log(`  ${what}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
/** The value that this share of all values does not exceed, between two values if needed. */
function percentile(values: number[], share: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (sorted.length - 1) * share;
  const below = sorted[Math.floor(at)]!;
  return below + (sorted[Math.ceil(at)]! - below) * (at % 1);
}
const spread = (values: number[]) =>
  `median ${percentile(values, 0.5).toFixed(1)}, 90% below ${percentile(values, 0.9).toFixed(1)}, worst ${Math.max(...values).toFixed(1)} (${values.length} photos)`;
/** Distance between two crops, as a share of the height. */
const distance = (a: Crop, b: Crop) =>
  Math.max(Math.hypot(a.centreX - b.centreX, a.centreY - b.centreY), Math.abs(a.height - b.height)) / a.height;
const degrees = (from: readonly number[], to: readonly number[]) => (Math.atan2(to[1]! - from[1]!, to[0]! - from[0]!) * 180) / Math.PI;

/** Where a point of the photo ends up, as fractions of the finished height from its top-left corner. */
function inFinished(crop: Crop, point: readonly number[]): [number, number] {
  const turn = (crop.angle * Math.PI) / 180;
  const [x, y] = [point[0]! - crop.centreX, point[1]! - crop.centreY];
  const across = x * Math.cos(turn) + y * Math.sin(turn);
  const down = y * Math.cos(turn) - x * Math.sin(turn);
  return [(across + crop.width / 2) / crop.height, down / crop.height + 0.5];
}

// Limits are set a little below the results in docs/TESTING.md.
describe('accuracy', () => {
  it('finds the same as the reference', () => {
    const same = dataset.filter((photo) => {
      const [a, b] = [expected.photos[photo.id]!, resultOf(photo)];
      return a.faceCount === b.faceCount && a.flags.join() === b.flags.join();
    });
    const distances = dataset
      .filter((photo) => expected.photos[photo.id]!.faceCount > 0 && resultOf(photo).face)
      .map((photo) => distance(expected.photos[photo.id]!.crop, resultOf(photo).crop) * 100);
    report('same faces and flags', `${same.length} of ${dataset.length}`);
    report('difference between crops, % of their height', spread(distances));
    expect(dataset).toHaveLength(120);
    expect(same.length).toBeGreaterThanOrEqual(117);
    expect(Math.max(...distances)).toBeLessThan(3);
  });

  it('finds faces in portraits, small faces and sideways photos', () => {
    for (const [category, least] of [['portrait', 57], ['small_face', 12], ['sideways', 5]] as const) {
      const photos = of(category);
      report(`${category}: faces found`, `${found(photos)} of ${photos.length}`);
      expect(found(photos)).toBeGreaterThanOrEqual(least);
    }
  });

  it('never finds a face where there is none', () => {
    const photos = of('no_face');
    expect(photos).toHaveLength(15);
    expect(found(photos)).toBe(0);
    for (const photo of photos) expect(resultOf(photo).flags[0]).toBe('no_face');
  });

  it('flags partial faces and several faces', () => {
    const partial = of('cut_off').filter((photo) => resultOf(photo).flags.length > 0).length;
    const several = of('several_faces').filter((photo) => hasFlag(photo, 'multiple_faces')).length;
    const wrongly = of('portrait').filter((photo) => hasFlag(photo, 'multiple_faces')).length;
    report('portraits without any flag', of('portrait').filter((photo) => resultOf(photo).flags.length === 0).length);
    report('partial faces to check, photos of several people flagged, portraits wrongly flagged', [partial, several, wrongly]);
    expect(partial).toBeGreaterThanOrEqual(8);
    expect(several).toBeGreaterThanOrEqual(9);
    expect(wrongly).toBeLessThanOrEqual(2);
  });

  it('places eyes accurately', () => {
    const every: number[] = [];
    const unflagged: number[] = [];
    // Sideways photos have their eyes above one another. The next test covers them.
    for (const photo of of('portrait', 'small_face')) {
      const result = resultOf(photo);
      const [left, right, ...others] = eyesOf(photo, result);
      if (result.faceCount !== 1 || !left || !right || others.length > 0) continue;
      const measured = [result.face!.leftEye, result.face!.rightEye].sort((a, b) => a[0] - b[0]);
      const error = Math.max(...[left, right].map((eye, i) => Math.hypot(eye[0] - measured[i]![0], eye[1] - measured[i]![1])));
      every.push((error / Math.hypot(right[0] - left[0], right[1] - left[1])) * 100);
      if (!hasFlag(photo, 'low_confidence', 'turned_away', 'excessive_tilt')) unflagged.push(every.at(-1)!);
    }
    report('eye position error, % of the distance between the eyes', spread(every));
    report('the same without photos flagged for review', spread(unflagged));
    expect(unflagged.length).toBeGreaterThan(40);
    expect(percentile(unflagged, 0.5)).toBeLessThan(8);
    expect(percentile(unflagged, 0.9)).toBeLessThan(16);
  });

  it('levels the eyes and puts them on the eye line', () => {
    const [before, after, heights, centres]: number[][] = [[], [], [], []];
    for (const photo of [...undoubted(), ...of('sideways')]) {
      const { crop, face, ...size } = resultOf(photo);
      let eyes = eyesOf(photo, size);
      if (eyes.length !== 2 || !face) continue;
      if (photo.category === 'sideways') {
        const topFirst = face.leftEye[1] < face.rightEye[1];
        eyes = eyes.sort((a, b) => (topFirst ? a[1] - b[1] : b[1] - a[1]));
      }
      const [left, right] = [inFinished(crop, eyes[0]!), inFinished(crop, eyes[1]!)];
      before!.push(Math.abs(degrees(eyes[0]!, eyes[1]!)));
      after!.push(Math.abs(degrees(left, right)));
      if (hasFlag(photo, 'tight_framing')) continue;
      heights!.push(Math.abs((left[1] + right[1]) / 2 - 0.46) * 100);
      centres!.push(Math.abs((left[0] + right[0]) / 2 - 413 / 531 / 2) * 100);
    }
    report('eye tilt before cropping, degrees', spread(before!));
    report('eye tilt after cropping, degrees', spread(after!));
    report('distance from the eye line, % of the finished height', spread(heights!));
    report('distance from the centre, % of the finished height', spread(centres!));
    expect(heights!.length).toBeGreaterThan(20);
    expect(percentile(after!, 0.5)).toBeLessThan(2.5);
    expect(percentile(after!, 0.9)).toBeLessThan(6);
    expect(percentile(heights!, 0.9)).toBeLessThan(7);
    expect(percentile(centres!, 0.9)).toBeLessThan(7);
  });

  it('keeps crops inside the photo, with the whole face', () => {
    for (const { crop, width, height } of Object.values(results)) {
      const turn = (crop.angle * Math.PI) / 180;
      for (const [across, down] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const) {
        const [x, y] = [across * crop.width, down * crop.height];
        const corner = [crop.centreX + x * Math.cos(turn) - y * Math.sin(turn), crop.centreY + x * Math.sin(turn) + y * Math.cos(turn)];
        expect(Math.min(...corner)).toBeGreaterThanOrEqual(-1);
        expect(corner[0]).toBeLessThanOrEqual(width + 1);
        expect(corner[1]).toBeLessThanOrEqual(height + 1);
      }
    }
    const photos = undoubted().filter((photo) => !hasFlag(photo, 'tight_framing'));
    const whole = photos.filter((photo) => {
      const { crop, width, height } = resultOf(photo);
      const [left, top, right, bottom] = photo.boxes.face![0]!;
      const middle = ((left + right) / 2) * width;
      return inFinished(crop, [middle, top * height])[1] >= 0 && inFinished(crop, [middle, bottom * height])[1] <= 1;
    });
    report('faces kept whole, forehead to chin', `${whole.length} of ${photos.length}`);
    expect(photos.length).toBeGreaterThan(20);
    expect(whole.length).toBeGreaterThanOrEqual(photos.length * 0.9);
  });

  it('measures known rotations', () => {
    const every = ROTATIONS.flatMap((rotation, i) => {
      const errors = Object.entries(rotated[i]!).flatMap(([id, copy]) => {
        const [before, after] = [resultOf({ id }).face!, results[copy]!.face];
        // The angle between the two, however often the photo was turned round.
        return after ? [Math.abs(((((after.roll - before.roll - rotation + 180) % 360) + 360) % 360) - 180)] : [];
      });
      report(`angle error when turned by ${rotation} degrees`, spread(errors));
      expect(errors.length).toBeGreaterThanOrEqual(11);
      return errors;
    });
    expect(percentile(every, 0.9)).toBeLessThan(4);
  });

  it('copes with blur, bad lighting and few pixels', () => {
    const count = (copies: Record<string, string>) => {
      const flags: Record<string, number> = {};
      for (const copy of Object.values(copies)) for (const flag of results[copy]!.flags) flags[flag] = (flags[flag] ?? 0) + 1;
      return (flag: string) => flags[flag] ?? 0;
    };
    report('blurry when blurred, dark and bright', [blurred, dark, bright].map((copies) => count(copies)('blurry')));
    report('without a face when blurred, dark, bright and small', [blurred, dark, bright, small].map((copies) => count(copies)('no_face')));
    const [blur, darkness, light, fewPixels] = [blurred, dark, bright, small].map(count) as [ReturnType<typeof count>, ...ReturnType<typeof count>[]];
    expect(blur('blurry') + blur('no_face')).toBeGreaterThanOrEqual(11);
    for (const flags of [darkness!, light!, fewPixels!]) expect(flags('no_face')).toBeLessThanOrEqual(1);
    for (const flags of [darkness!, light!]) expect(flags('blurry')).toBeLessThanOrEqual(2);
    expect(fewPixels!('low_resolution')).toBe(12);
  });
});

it('finds the face in an area chosen by the user', async () => {
  expect(expected.areas.length).toBeGreaterThan(5);
  for (const { id, area, faceCount, crop } of expected.areas) {
    const result = await page.evaluate(([id, area]) => window.page.analyse(`${id}.jpg`, area), [id, area] as const);
    expect(result.faceCount, id).toBe(faceCount);
    expect(distance(crop, result.crop), id).toBeLessThan(0.05);
  }
});

it('shows exactly the chosen part of the photo', async () => {
  const differences: number[] = [];
  for (const id of largePortraits) {
    const photo = await page.evaluate(
      ([id, crop]) => window.page.render(`${id}.jpg`, crop, {}, `finished/${id}.png`),
      [id, expected.photos[id]!.crop] as const,
    );
    expect(photo).toMatchObject({ type: 'image/png', width: 413, height: 531 });
    differences.push(photo.difference!);
  }
  report('mean difference from a simple rendering, of 255', spread(differences));
  expect(differences).toHaveLength(12);
  expect(percentile(differences, 0.5)).toBeLessThan(2);
  expect(Math.max(...differences)).toBeLessThan(3);
});

it('writes the resolution into final photos', async () => {
  const id = largePortraits[0]!;
  const render = (format: 'jpeg' | 'png') =>
    page.evaluate(([id, crop, format]) => window.page.render(`${id}.jpg`, crop, { format, dpi: 300 }), [id, expected.photos[id]!.crop, format] as const);
  const jpeg = await render('jpeg');
  expect(jpeg.type).toBe('image/jpeg');
  // JFIF header: units (1 is inches), then the resolution across and down.
  expect(jpeg.start.slice(6, 18)).toEqual([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 1, 44, 1, 44]);
  const png = Buffer.from((await render('png')).start);
  const at = png.indexOf('pHYs');
  expect([png.readUInt32BE(at + 4), png.readUInt32BE(at + 8), png[at + 12]]).toEqual([11811, 11811, 1]);
});

it('reads every accepted kind of photo, and refuses damaged ones', async () => {
  const upright = await page.evaluate(() => window.page.analyse('png.png'));
  for (const kind of kinds) {
    const found = await page.evaluate((file) => window.page.analyse(file), kind);
    expect(found.faceCount, kind).toBe(1);
    expect([found.width, found.height], kind).toEqual([upright.width, upright.height]);
    expect(distance(upright.crop, found.crop), kind).toBeLessThan(0.05);
    expect(found.preview.type).toBe('image/jpeg');
    expect(Math.max(found.preview.width, found.preview.height)).toBeLessThanOrEqual(1280);
  }
  for (const file of ['damaged.jpg', 'text.jpg']) {
    expect(await page.evaluate((file) => window.page.problemWith(file), file), file).toBe('unreadable');
  }
  expect(await page.evaluate(() => window.page.problemWith('huge.png'))).toBe('too_many_pixels');
});

it('makes transparent areas white', async () => {
  const crop = { centreX: 100, centreY: 128, width: 200, height: 257, angle: 0 };
  for (const angle of [0, 3]) {
    const photo = await page.evaluate((crop) => window.page.render('clear.png', crop), { ...crop, centreX: 200, centreY: 200, angle });
    expect(photo.corner).toEqual([255, 255, 255]);
  }
});

it('processes photos from a ZIP file', async () => {
  const { faces, rejected } = await page.evaluate(() => window.page.archive('photos.zip'));
  expect(faces).toHaveLength(3);
  expect(faces.every(({ faceCount }) => faceCount === 1)).toBe(true);
  expect(rejected).toEqual([{ name: 'notes.txt', reason: 'unsupported_type' }]);
});

it('processes a 48-megapixel photo', async () => {
  const { width, height, faceCount, crop } = await page.evaluate(() => window.page.analyse('48mp.jpg'));
  expect(width * height).toBeGreaterThan(47e6);
  expect(faceCount).toBe(1);
  const photo = await page.evaluate((crop) => window.page.render('48mp.jpg', crop), crop);
  expect(photo).toMatchObject({ width: 413, height: 531 });
});

it('contacts no other servers', () => {
  expect(requests).toBeGreaterThan(200);
  expect(elsewhere).toEqual([]);
});
