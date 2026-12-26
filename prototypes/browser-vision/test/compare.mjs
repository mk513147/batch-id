/* global console, process */
// Compares a browser's results with Python's, photo by photo. Run: node test/compare.mjs [chrome|firefox|webkit]
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../../..');
const read = (name) => JSON.parse(readFileSync(join(import.meta.dirname, '../work', `${name}.json`)));
const python = read('python');
const browser = read(process.argv[2] ?? 'chrome');
const dataset = join(root, 'tests/fixtures/dataset');
const originals = JSON.parse(readFileSync(join(dataset, 'dataset_manifest.json'))).images.map(({ id, category }) => ({
  id: `${id} (${category})`,
  hash: createHash('sha256').update(readFileSync(join(dataset, 'images', `${id}.jpg`))).digest('hex'),
}));
const spread = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  return `median ${sorted[sorted.length >> 1].toFixed(2)}, 90% below ${sorted[Math.floor(sorted.length * 0.9)].toFixed(2)}, worst ${sorted.at(-1).toFixed(2)}`;
};

const moved = [];
const turned = [];
let same = 0;
for (const { id, hash } of originals) {
  const [a, b] = [python[hash], browser[hash]];
  if (a.width !== b.width || a.height !== b.height) console.log(`${id}: different photo size`);
  if (a.flags.join() === b.flags.join() && a.faceCount === b.faceCount) same++;
  else {
    const show = (r) => `${r.faceCount} faces, ${r.face?.confidence.toFixed(3) ?? '-'}, [${r.flags.join(' ')}]`;
    console.log(`${id}\n    Python:  ${show(a)}\n    browser: ${show(b)}`);
  }
  if (!a.face || !b.face) continue;
  const furthest = Math.max(
    Math.hypot(a.crop.centreX - b.crop.centreX, a.crop.centreY - b.crop.centreY),
    Math.abs(a.crop.height - b.crop.height),
  );
  moved.push((furthest / a.crop.height) * 100);
  turned.push(Math.abs(((a.crop.angle - b.crop.angle + 540) % 360) - 180));
}
console.log(`same faces and flags: ${same} of ${originals.length}`);
console.log(`crop position or size, % of crop height: ${spread(moved)} (${moved.length} photos)`);
console.log(`crop angle, degrees: ${spread(turned)}`);
