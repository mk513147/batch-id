/* global clearInterval, console, document, performance, process, setInterval, window */
// Chooses photos on the page like a user and checks what appears. Run: node test/page.mjs [chrome|msedge|firefox|webkit]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '../serve.mjs';
import { launch } from './launch.mjs';

const name = process.argv[2] ?? 'chrome';
const work = join(import.meta.dirname, '../work');
const samples = join(work, 'photos/samples');
const portraits = Object.keys(JSON.parse(readFileSync(join(samples, 'renders.json')))).slice(0, 6);
const files = [...portraits.map((id) => `${id}.jpg`), 'png.png', 'webp.webp', '12mp.jpg', 'damaged.jpg'];
const server = await serve();
const browser = await launch(name);
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.goto(server.url);
  // The longest time the page could not react while photos were processed.
  await page.evaluate(() => {
    let last = performance.now();
    window.longest = 0;
    window.timer = setInterval(() => {
      window.longest = Math.max(window.longest, performance.now() - last);
      last = performance.now();
    }, 10);
  });
  const started = performance.now();
  await page.setInputFiles('input', files.map((file) => join(samples, file)));
  await page.waitForFunction(
    (count) => {
      const items = [...document.querySelectorAll('li')];
      return items.length === count && items.every((item) => !item.textContent.includes('working'));
    },
    files.length,
    { timeout: 50_000 },
  );
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  const longest = await page.evaluate(() => (clearInterval(window.timer), Math.round(window.longest)));
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  const items = await page.locator('li').evaluateAll((all) =>
    all.map((item) => {
      const image = item.querySelector('img');
      return { text: item.textContent, size: image && `${image.naturalWidth}x${image.naturalHeight}` };
    }),
  );
  await page.screenshot({ path: join(work, `page-${name}.png`), fullPage: true });
  assert.equal(items.at(-1).text, 'damaged.jpg: could not be read');
  assert.ok(items.slice(0, -1).every(({ size }) => size === '413x531'), JSON.stringify(items));
  assert.deepEqual(problems, []);
  console.log(`${name} ${browser.version()}: ${files.length} photos in ${seconds} s, page unresponsive for at most ${longest} ms`);
} finally {
  await browser.close();
  server.close();
}
