/* global console, fetch, performance, process, window */
// Analyses the recorded photos in a browser and saves the results. Run: node test/browser.mjs [chrome|msedge|firefox|webkit]
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '../serve.mjs';
import { launch } from './launch.mjs';

const name = process.argv[2] ?? 'chrome';
const work = join(import.meta.dirname, '../work');
const photos = Object.keys(JSON.parse(readFileSync(join(work, 'python.json'))));
const server = await serve();
const browser = await launch(name);
try {
  const elsewhere = new Set();
  const started = performance.now();
  // Two pages, so that browsers that cannot draw in a worker also process two photos at a time.
  const halves = await Promise.all([0, 1].map((half) => analyse(photos.filter((_, i) => i % 2 === half), elsewhere)));
  const results = Object.assign({}, ...halves);
  writeFileSync(join(work, `${name}.json`), JSON.stringify(results));
  console.log(`${name} ${browser.version()}: ${Object.keys(results).length} photos in ${Math.round((performance.now() - started) / 1000)} s`);
  console.log('requests to other servers:', elsewhere.size ? [...elsewhere] : 'none');
} finally {
  await browser.close();
  server.close();
}

async function analyse(names, elsewhere) {
  const page = await browser.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error' && !/INFO|WARNING/.test(message.text())) console.log('page:', message.text());
  });
  page.on('pageerror', (error) => console.log('page:', error.message));
  page.on('request', (request) => {
    if (!request.url().startsWith(server.url) && !request.url().startsWith('blob:')) elsewhere.add(request.url());
  });
  await page.goto(server.url);
  return page.evaluate(async (names) => {
    const { startWorker, direct, PRESET } = window.prototype;
    const worker = 'OffscreenCanvas' in window && startWorker();
    const results = {};
    for (const photo of names) {
      const file = await (await fetch(`/photos/${photo}.jpg`)).blob();
      results[photo] = await (worker ? worker.call('analyse', file, PRESET) : direct.analyseFile(file, PRESET));
    }
    return results;
  }, names);
}
