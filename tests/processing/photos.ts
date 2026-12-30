/** The photos these tests use: those described in docs/DATASET_LICENSES.md, and changed copies made in memory. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Crop } from '@batch-id/contracts';
import sharp, { type Sharp } from 'sharp';
import { makeZip } from '../../apps/web/tests/make-zip.ts';

type Point = [number, number];
/** Left, top, right, bottom. */
type Box = [number, number, number, number];
type Category = 'portrait' | 'small_face' | 'cut_off' | 'sideways' | 'several_faces' | 'no_face';

export interface DatasetPhoto {
  id: string;
  category: Category;
  /** Drawn by people, as fractions of the photo. */
  boxes: { face?: Box[]; eye?: Box[]; head?: Box[] };
}
interface Found {
  faceCount: number;
  flags: string[];
  crop: Crop;
}

const folder = join(import.meta.dirname, '../fixtures/dataset');
const read = (file: string) => JSON.parse(readFileSync(join(folder, file), 'utf8'));
export const dataset = (read('dataset_manifest.json') as { images: DatasetPhoto[] }).images;
/** What the Python program from which the web app's code was ported found in the same photos. */
export const expected = read('expected.json') as {
  photos: Record<string, Found>;
  /** Looking only around the second largest face in photos of several people. */
  areas: { id: string; area: Crop; faceCount: number; crop: Crop }[];
};

const original = (id: string) => readFileSync(join(folder, 'images', `${id}.jpg`));
if (!dataset.every(({ id }) => existsSync(join(folder, 'images', `${id}.jpg`)))) {
  throw new Error('Download the test photos first: npm run dataset:download');
}

/** Files are made when they are first asked for. */
const makers = new Map<string, () => Buffer | Promise<Buffer>>(dataset.map(({ id }) => [`${id}.jpg`, () => original(id)]));
const made = new Map<string, Buffer | Promise<Buffer>>();
export async function fileOf(path: string): Promise<Buffer | undefined> {
  const make = makers.get(path);
  if (make && !made.has(path)) made.set(path, make());
  return made.get(path);
}

/** Makes the photos of a folder available as `name/file`, and returns these paths. */
export function addFolder(name: string, path: string): string[] {
  return readdirSync(path).map((file) => {
    makers.set(`${name}/${file}`, () => readFileSync(join(path, file)));
    return `${name}/${file}`;
  });
}

const portraits = dataset.filter(({ id, category }) => category === 'portrait' && expected.photos[id]!.faceCount === 1);
const pick = (doubts: string[]) =>
  portraits.filter(({ id }) => !expected.photos[id]!.flags.some((flag) => doubts.includes(flag))).slice(0, 12).map(({ id }) => id);
/** Portraits with enough pixels for the finished size. */
export const largePortraits = pick(['low_resolution']);
/** Portraits without doubts about the face. */
export const clearPortraits = pick(['no_face', 'multiple_faces', 'low_confidence', 'turned_away', 'blurry']);

const upright = (id: string) => sharp(original(id)).autoOrient();
/** Applies a change to the clear portraits, and returns the names of the results. */
function change(name: string, apply: (photo: Sharp, size: { width: number; height: number }) => Sharp): Record<string, string> {
  return Object.fromEntries(
    clearPortraits.map((id) => {
      const path = `${name}/${id}.jpg`;
      makers.set(path, async () => {
        const { data, info } = await upright(id).png().toBuffer({ resolveWithObject: true });
        return apply(sharp(data), info).jpeg({ quality: 95 }).toBuffer();
      });
      return [id, path];
    }),
  );
}

export const ROTATIONS = [-15, 10, 45, 90, 180];
export const rotated = ROTATIONS.map((degrees) => change(`turned ${degrees}`, (photo) => photo.rotate(degrees, { background: 'black' })));
export const blurred = change('blurred', (photo, { width, height }) => photo.blur(Math.min(width, height) / 100));
export const dark = change('dark', (photo) => photo.linear(0.25, 0));
export const bright = change('bright', (photo) => photo.linear(1.6, 0));
export const small = change('small', (photo, { width, height }) => photo.resize(width >> 2, height >> 2, { fit: 'fill' }));

const source = () => upright(largePortraits[0]!);
const sizeOfSource = async () => (await source().png().toBuffer({ resolveWithObject: true })).info;
/** One photo in every kind of file that is accepted. All look the same when opened. */
const KINDS: Record<string, () => Promise<Buffer>> = {
  'png.png': () => source().png().toBuffer(),
  'webp.webp': () => source().webp({ quality: 90 }).toBuffer(),
  'grey.jpg': () => source().toColourspace('b-w').jpeg({ quality: 92 }).toBuffer(),
  'cmyk.jpg': () => source().toColourspace('cmyk').jpeg({ quality: 92 }).toBuffer(),
  'sixteen-bit.png': () => source().toColourspace('rgb16').png().toBuffer(),
  // Stored sideways with a note to turn it back, as phones do.
  'sideways.jpg': async () =>
    sharp(await source().png().toBuffer()).rotate(-90).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toBuffer(),
  // More transparent towards the left.
  'transparent.png': async () => {
    const { data, info } = await source().removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixels = Buffer.alloc(info.width * info.height * 4);
    for (let i = 0; i < info.width * info.height; i++) {
      data.copy(pixels, i * 4, i * 3, i * 3 + 3);
      pixels[i * 4 + 3] = 60 + Math.round((195 * (i % info.width)) / (info.width - 1));
    }
    return sharp(pixels, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  },
};
export const kinds = Object.keys(KINDS);
for (const [path, make] of Object.entries(KINDS)) makers.set(path, make);
makers.set('clear.png', () =>
  sharp({ create: { width: 400, height: 400, channels: 4, background: { r: 200, g: 0, b: 0, alpha: 0 } } }).png().toBuffer(),
);
makers.set('damaged.jpg', () => {
  const content = original(largePortraits[0]!);
  return content.subarray(0, content.length / 2);
});
makers.set('text.jpg', () => Buffer.from('not a photo'));
// Claims to have 10 gigapixels.
makers.set('huge.png', async () => {
  const content = Buffer.from((await fileOf('png.png'))!);
  content.writeUInt32BE(100_000, 16);
  content.writeUInt32BE(100_000, 20);
  return content;
});
makers.set('48mp.jpg', async () => {
  const { width, height } = await sizeOfSource();
  const factor = Math.sqrt(48.5e6 / (width * height));
  return source().resize(Math.round(width * factor), Math.round(height * factor), { fit: 'fill', kernel: 'cubic' }).jpeg({ quality: 90 }).toBuffer();
});
makers.set('photos.zip', () =>
  makeZip([
    ...largePortraits.slice(0, 3).map((id, number) => ({ name: `class/${number}.jpg`, content: original(id) })),
    { name: 'class/notes.txt', content: Buffer.from('not a photo') },
  ]),
);

/**
 * A finished photo made in the simplest way, to compare with: every pixel is the mean of points spread over the area
 * it covers in the original.
 */
async function finished(id: string, crop: Crop, size: { width: number; height: number }): Promise<Buffer> {
  const { data, info } = await upright(id).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const turn = (crop.angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const points = Math.max(1, Math.ceil(crop.height / size.height));
  const pixels = Buffer.alloc(size.width * size.height * 3);
  const inside = (value: number, length: number) => Math.min(Math.max(value, 0), length - 1);
  for (let row = 0; row < size.height; row++) {
    for (let column = 0; column < size.width; column++) {
      const sum = [0, 0, 0];
      for (let point = 0; point < points * points; point++) {
        const across = ((column + ((point % points) + 0.5) / points) / size.width - 0.5) * crop.width;
        const down = ((row + (Math.floor(point / points) + 0.5) / points) / size.height - 0.5) * crop.height;
        const x = crop.centreX + across * cos - down * sin - 0.5;
        const y = crop.centreY + across * sin + down * cos - 0.5;
        const [left, top] = [Math.floor(x), Math.floor(y)];
        for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
          const weight = (i ? x - left : 1 - x + left) * (j ? y - top : 1 - y + top);
          const from = (inside(top + j, info.height) * info.width + inside(left + i, info.width)) * 3;
          for (let channel = 0; channel < 3; channel++) sum[channel]! += data[from + channel]! * weight;
        }
      }
      sum.forEach((value, channel) => (pixels[(row * size.width + column) * 3 + channel] = Math.round(value / points ** 2)));
    }
  }
  return sharp(pixels, { raw: { ...size, channels: 3 } }).png().toBuffer();
}
for (const id of largePortraits) {
  makers.set(`finished/${id}.png`, () => finished(id, expected.photos[id]!.crop, { width: 413, height: 531 }));
}

/** Centres of the eyes as marked by people, from left to right. */
export const eyesOf = ({ boxes }: DatasetPhoto, { width, height }: { width: number; height: number }): Point[] =>
  (boxes.eye ?? []).map((box): Point => [((box[0] + box[2]) / 2) * width, ((box[1] + box[3]) / 2) * height]).sort((a, b) => a[0] - b[0]);
