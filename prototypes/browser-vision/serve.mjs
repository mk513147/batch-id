/* global URL, console, process */
// Builds the prototype and serves it with the app's security headers. Run: node serve.mjs
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { build } from 'esbuild';
import { withFixedBatch } from './fixed-batch.mjs';

const here = import.meta.dirname;
const root = join(here, '..', '..');
const folders = {
  '/litert/': join(here, 'node_modules/@litertjs/core/wasm'),
  '/models/': join(here, 'work/models'),
  '/photos/': join(here, 'work/photos'),
};
const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.jpg': 'image/jpeg' };

// The policy in apps/web/public/_headers, plus the one permission that WebAssembly needs.
const policy = readFileSync(join(root, 'apps/web/public/_headers'), 'utf8')
  .match(/Content-Security-Policy: (.*)/)[1]
  .replace("default-src 'self';", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval';")
  // Shows finished photos on the page before they are uploaded.
  .replace("img-src 'self' data:", "img-src 'self' data: blob:");

export async function serve(port = 0) {
  mkdirSync(join(here, 'work/models'), { recursive: true });
  for (const model of ['blaze_face_full_range.tflite', 'face_landmarks_detector.tflite']) {
    const original = readFileSync(join(root, 'services/worker/models', model));
    writeFileSync(join(here, 'work/models', model), withFixedBatch(original));
  }
  await build({
    entryPoints: [join(here, 'src/page.ts'), join(here, 'src/worker.ts')],
    outdir: join(here, 'work/dist'),
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2022',
  });
  const server = createServer((request, response) => {
    const path = normalize(new URL(request.url, 'http://localhost').pathname).replaceAll('\\', '/');
    const prefix = Object.keys(folders).find((name) => path.startsWith(name));
    const file = prefix
      ? join(folders[prefix], path.slice(prefix.length))
      : path === '/'
        ? join(here, 'src/index.html')
        : join(here, 'work/dist', path);
    if (path.includes('..') || !existsSync(file)) return response.writeHead(404).end();
    response.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy': policy,
    });
    createReadStream(file).pipe(response);
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

if (process.argv[1] === import.meta.filename) console.log(`Open ${(await serve(5180)).url}`);
