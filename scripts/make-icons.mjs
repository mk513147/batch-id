// Draws the PNG icons from icon.svg with an installed browser. Run it after changing the SVG:
// node scripts/make-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser } from './browser.mjs';

const folder = join(import.meta.dirname, '..', 'apps', 'web', 'public', 'icons');
const svg = readFileSync(join(folder, 'icon.svg'), 'utf8');
// Phones cut these into their own shape, so the colour must reach the corners.
const square = svg.replace(' rx="96"', '');

const browser = await launchBrowser();
const page = await browser.newPage();
for (const [name, size, source] of [
  ['icon-192.png', 192, svg],
  ['icon-512.png', 512, svg],
  ['icon-maskable-512.png', 512, square],
  ['apple-touch-icon.png', 180, square],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0;display:block}</style>${source}`);
  writeFileSync(join(folder, name), await page.screenshot({ omitBackground: true }));
}
await browser.close();
