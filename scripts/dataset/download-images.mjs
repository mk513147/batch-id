// Downloads the test photos listed in the manifest and verifies each one. Never commit or share them.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PARALLEL = 8;
const folder = join(import.meta.dirname, '../../tests/fixtures/dataset');
const { images } = JSON.parse(readFileSync(join(folder, 'dataset_manifest.json'), 'utf8'));
mkdirSync(join(folder, 'images'), { recursive: true });

const matches = (content, sha256) => createHash('sha256').update(content).digest('hex') === sha256;

/** Whether the photo is there and right in the end. */
async function download({ id, sha256 }) {
  const path = join(folder, 'images', `${id}.jpg`);
  if (existsSync(path) && matches(readFileSync(path), sha256)) return true;
  const response = await fetch(`https://open-images-dataset.s3.amazonaws.com/validation/${id}.jpg`, { signal: AbortSignal.timeout(30_000) });
  const content = Buffer.from(await response.arrayBuffer());
  if (!response.ok || !matches(content, sha256)) return false;
  writeFileSync(path, content);
  return true;
}

const waiting = [...images];
let present = 0;
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    for (let image; (image = waiting.pop()); ) {
      const ok = await download(image).catch(() => false);
      if (ok) present++;
      else console.error(`${image.id} could not be downloaded.`);
    }
  }),
);
console.log(`${present} of ${images.length} photos are present and verified`);
if (present < images.length) process.exitCode = 1;
