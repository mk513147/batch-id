/* global Buffer, console, fetch, get, middle, performance, process, window */
// Measures the prototype in Chrome. Run: node test/measure.mjs speed|batch|slow|files|large|download
// Run one at a time: other work on the computer distorts the times.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { chromium } from 'playwright-core';
import { serve } from '../serve.mjs';

const work = join(import.meta.dirname, '../work');
const samples = join(work, 'photos/samples');
const server = await serve();
const start = async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage();
  await page.goto(server.url);
  await page.evaluate(() => {
    window.get = async (name) => (await fetch(`/photos/samples/${name}`)).blob();
    window.middle = (values) => Math.round(values.sort((a, b) => a - b)[values.length >> 1]);
  });
  return { browser, page };
};

let { browser, page } = await start();
console.log('first load, ms:', await page.evaluate(async () => {
  const started = performance.now();
  window.worker = window.prototype.startWorker();
  await window.worker.call('load');
  return Math.round(performance.now() - started);
}));
const time = (name, runs) => page.evaluate(async ([name, runs]) => {
  const { PRESET } = window.prototype;
  const file = await get(name);
  const all = { decode: [], analyse: [], render: [] };
  for (let i = 0; i < runs; i++) {
    const { crop, times } = await window.worker.call('analyse', file, PRESET);
    const { time } = await window.worker.call('render', file, crop, PRESET, 300, 'jpeg');
    all.decode.push(times.decode);
    all.analyse.push(times.analyse);
    all.render.push(time);
  }
  return Object.fromEntries(Object.entries(all).map(([key, values]) => [key, middle(values)]));
}, [name, runs]);
const part = process.argv[2];
const names = Object.keys(JSON.parse(readFileSync(join(samples, 'renders.json'))));
if (part === 'speed') {
await time(`${names[0]}.jpg`, 3);
console.log('about 1 megapixel, median ms:', await time(`${names[0]}.jpg`, 9));
console.log('12 megapixels, median ms:', await time('12mp.jpg', 7));
}

if (part === 'batch') for (const workers of [1, 2, 3]) {
  console.log(`12 photos of 12 megapixels, ${workers} at a time, seconds:`, await page.evaluate(async (count) => {
    const { startWorker, PRESET } = window.prototype;
    const file = await get('12mp.jpg');
    const pool = Array.from({ length: count }, startWorker);
    await Promise.all(pool.map((worker) => worker.call('load')));
    let left = 12;
    const started = performance.now();
    await Promise.all(pool.map(async (worker) => {
      while (left-- > 0) {
        const { crop } = await worker.call('analyse', file, PRESET);
        await worker.call('render', file, crop, PRESET, 300, 'jpeg');
      }
    }));
    const seconds = (performance.now() - started) / 1000;
    pool.forEach((worker) => worker.stop());
    return seconds.toFixed(1);
  }, workers));
}

// Slowing down a page does not reliably slow its workers, so this runs on the page itself.
if (part === 'slow') {
const devtools = await page.context().newCDPSession(page);
for (const rate of [1, 4]) {
  await devtools.send('Emulation.setCPUThrottlingRate', { rate });
  console.log(`12 megapixels on a processor slowed ${rate}x, median ms:`, await page.evaluate(async () => {
    const { direct, PRESET } = window.prototype;
    const file = await get('12mp.jpg');
    const totals = [];
    for (let i = 0; i < 3; i++) {
      const started = performance.now();
      const { crop } = await direct.analyseFile(file, PRESET);
      await direct.renderFile(file, crop, PRESET, 300, 'jpeg');
      totals.push(performance.now() - started);
    }
    return middle(totals);
  }));
}
}

if (part === 'files') {
const began = performance.now();
const finals = await page.evaluate(async () => {
  const { PRESET } = window.prototype;
  const crops = await (await get('renders.json')).text();
  const finals = {};
  for (const [name, crop] of Object.entries(JSON.parse(crops))) {
    for (const format of ['png', 'jpeg']) {
      const { content } = await window.worker.call('render', await get(`${name}.jpg`), crop, PRESET, 300, format);
      // As text, because passing the bytes as a list of numbers takes very long.
      finals[`${name}.browser.${format}`] = new Uint8Array(await content.arrayBuffer()).toBase64();
    }
  }
  return finals;
});
for (const [name, content] of Object.entries(finals)) writeFileSync(join(samples, name), Buffer.from(content, 'base64'));

console.log('24 final photos, seconds:', ((performance.now() - began) / 1000).toFixed(1));
const unusual = ['png.png', 'webp.webp', 'grey.jpg', 'cmyk.jpg', 'transparent.png', 'sixteen-bit.png', 'damaged.jpg', 'text.jpg'];
console.log('unusual files:', await page.evaluate(async (names) => {
  const results = {};
  for (const name of names) {
    try {
      const { faceCount, flags } = await window.worker.call('analyse', await get(name), window.prototype.PRESET);
      results[name] = `${faceCount} face, [${flags.join(' ')}]`;
    } catch (error) {
      results[name] = `refused: ${error.message}`;
    }
  }
  return results;
}, unusual));
}
await browser.close();

if (part === 'large') for (const name of ['12mp.jpg', '48mp.jpg']) {
  ({ browser, page } = await start());
  await page.evaluate(async () => void (await (window.worker = window.prototype.startWorker()).call('load')));
  const devtools = await browser.newBrowserCDPSession();
  const peak = async () => {
    const { processInfo } = await devtools.send('SystemInfo.getProcessInfo');
    const ids = processInfo.filter(({ type }) => type === 'renderer').map(({ id }) => id);
    const query = `(Get-Process -Id ${ids.join(',')} | Measure-Object PeakPagedMemorySize64 -Maximum).Maximum`;
    return Math.round(Number(execFileSync('powershell', ['-NoProfile', '-Command', query])) / 1e6);
  };
  const before = await peak();
  const times = await time(name, 1);
  console.log(`${name}: peak tab memory ${before} MB before, ${await peak()} MB after one photo. First photo, ms:`, times);
  await browser.close();
}
server.close();

if (part === 'download') {
const size = (path) => {
  const content = readFileSync(path);
  return brotliCompressSync(content, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length / 1e6;
};
const wasm = join(import.meta.dirname, '../node_modules/@litertjs/core/wasm/litert_wasm_internal');
const models = readdirSync(join(work, 'models')).map((name) => size(join(work, 'models', name)));
console.log(`download, MB compressed: runtime ${(size(`${wasm}.wasm`) + size(`${wasm}.js`)).toFixed(1)}, models ${models.reduce((a, b) => a + b).toFixed(1)}`);
}
