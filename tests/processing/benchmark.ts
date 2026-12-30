// Measures each step of the processing with the photos of a folder, and puts all cutouts on sheets to look at.
// Run: node tests/processing/benchmark.ts <folder> <name of the results> [small|large] [number of photos]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { launch, serve } from './browser.ts';
import { addFolder } from './photos.ts';

const [folder, name, model = 'small', limit] = process.argv.slice(2);
if (!folder || !name || (model !== 'small' && model !== 'large')) throw new Error('Give a folder with photos and a name for the results.');
const all = addFolder('samples', folder).toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true }));
// Spread over the whole folder.
const count = Math.min(all.length, Number(limit ?? all.length));
const paths = Array.from({ length: count }, (_, i) => all[Math.floor((i * all.length) / count)]!);
const results = join(import.meta.dirname, '../../test-results/benchmark', name);
for (const kind of ['', 'before', 'after', 'seen', 'mask']) mkdirSync(join(results, kind), { recursive: true });

const server = await serve(`benchmark-${name}`);
const browser = await launch(process.env.BROWSER ?? 'chrome');
const measured: Awaited<ReturnType<Window['page']['measure']>>[] = [];
try {
  const page = await browser.newPage();
  await page.goto(server.url);
  await page.waitForFunction(() => window.page);
  // Loads the models.
  await page.evaluate(([path, model]) => window.page.measure(path, model, '#00c800'), [paths[0]!, model] as const);
  for (const path of paths) {
    const result = await page.evaluate(([path, model]) => window.page.measure(path, model, '#00c800'), [path, model] as const);
    measured.push(result);
    for (const kind of ['before', 'after', 'seen', 'mask'] as const) {
      writeFileSync(join(results, kind, `${path.split('/')[1]}.png`), Buffer.from(result[kind], 'base64'));
    }
  }
} finally {
  await browser.close();
  await server.close();
}

const at = (values: number[], share: number) => values.toSorted((a, b) => a - b)[Math.floor((values.length - 1) * share)]!;
const line = (step: string, values: number[]) => console.log(`${step.padEnd(14)} median ${at(values, 0.5).toFixed(0)} ms, 90% below ${at(values, 0.9).toFixed(0)} ms`);
for (const step of Object.keys(measured[0]!.times)) line(step, measured.map(({ times }) => times[step]!));
line('all steps', measured.map(({ times }) => Object.values(times).reduce((sum, time) => sum + time, 0)));
writeFileSync(join(results, 'results.json'), JSON.stringify(measured.map(({ times, crop, flags, face, faceKept }, i) => ({ path: paths[i], times, crop, flags, face, faceKept })), null, 1));

const [WIDTH, HEIGHT, ACROSS, DOWN] = [150, 193, 12, 4];
for (let sheet = 0; sheet * ACROSS * DOWN < paths.length; sheet++) {
  const start = sheet * ACROSS * DOWN;
  const tiles = await Promise.all(
    measured.slice(start, start + ACROSS * DOWN).map(async ({ after }, i) => {
      const label = Buffer.from(`<svg width="60" height="16"><rect width="60" height="16"/><text x="3" y="12" font-size="12" fill="white">${paths[start + i]!.split('/')[1]}</text></svg>`);
      const input = await sharp(Buffer.from(after, 'base64')).resize(WIDTH, HEIGHT).composite([{ input: label, left: 0, top: 0 }]).png().toBuffer();
      return { input, left: (i % ACROSS) * WIDTH, top: Math.floor(i / ACROSS) * HEIGHT };
    }),
  );
  await sharp({ create: { width: ACROSS * WIDTH, height: DOWN * HEIGHT, channels: 3, background: 'black' } }).composite(tiles).png().toFile(join(results, `sheet-${sheet + 1}.png`));
}
console.log(`Sheets: ${results}`);
