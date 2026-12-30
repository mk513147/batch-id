// Downloads the models for the web app and prepares them. Does nothing if they are ready.
// The build runs it: node scripts/models.mjs
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listEntries, readEntry } from '../apps/web/src/processing/zip.ts';

const folder = join(import.meta.dirname, '../apps/web/src/processing/models');
const source = 'https://huggingface.co/litert-community';

// Google's MediaPipe BlazeFace and Face Mesh V2, both Apache-2.0. `prepared` is the checksum after withFixedBatch.
const MODELS = [
  {
    file: 'blaze_face_full_range.tflite',
    url: `${source}/MediaPipe-FaceDetector-BlazeFace-Full-Range/resolve/6bc74b6a14695b84caafcfb763b14ee633f02f60/blaze_face_full_range.tflite`,
    sha256: '3698b18f063835bc609069ef052228fbe86d9c9a6dc8dcb7c7c2d69aed2b181b',
    prepared: '3698b18f063835bc609069ef052228fbe86d9c9a6dc8dcb7c7c2d69aed2b181b',
  },
  {
    file: 'face_landmarks_detector.tflite',
    // Inside a ZIP bundle.
    url: `${source}/MediaPipe-FaceLandmarker/resolve/cfb66f449dc5cb9f8dada3d52174d4cdae1c9ef1/face_landmarker.task`,
    sha256: 'c7d54204ce0448474c7f3fa9af494787c0965cbdd6f20fc72867e43046bd43d5',
    prepared: '1daa04f631a8592b92cca082240645b8c1cb0b0c1ff7ee9b031fa4fb8842dbc2',
  },
];

// The background models, for ONNX Runtime: Longpipe (MIT) and BiRefNet lite (MIT).
const BACKGROUND_MODELS = [
  {
    file: 'longpipe-large.onnx',
    url: 'https://huggingface.co/Longpipe/longpipe/resolve/521aefefe13e238aeb8bab0916e6dfe2456bbdd1/onnx/large/matting_portrait.onnx',
    sha256: 'c3333f3740bcbfc8054aec5919ee9d2388dea188c13b4a507b4d75e722af347b',
    parts: 1,
  },
  {
    file: 'birefnet-lite-512.onnx',
    url: 'https://huggingface.co/studioludens/birefnet-lite-512/resolve/962e67969ec6acec9c19fab76acee4f5e22e990c/onnx/model.onnx',
    sha256: '1cb0fb360dadd15af77c639085d77a9df67db0c64315560c3de005f676345ac2',
    // Cloudflare Pages takes no files above 25 MiB.
    parts: 8,
  },
];

const checksum = (content) => createHash('sha256').update(content).digest('hex');

/**
 * LiteRT.js cannot run a model whose batch size is left open. Returns a copy with the open size (-1) in tensor
 * shapes set to 1. The weights and calculations are untouched.
 * Field numbers: https://github.com/google-ai-edge/LiteRT/blob/main/tflite/converter/schema/schema.fbs
 */
function withFixedBatch(model) {
  const copy = Buffer.from(model);
  const follow = (at) => at + copy.readUInt32LE(at);
  /** Where a table's field points, or 0 if the field is missing. */
  const field = (table, number) => {
    const layout = table - copy.readInt32LE(table);
    const slot = 4 + number * 2;
    const offset = slot < copy.readUInt16LE(layout) ? copy.readUInt16LE(layout + slot) : 0;
    return offset && follow(table + offset);
  };
  const entries = (vector) => (vector ? Array.from({ length: copy.readUInt32LE(vector) }, (_, i) => vector + 4 + i * 4) : []);
  for (const graph of entries(field(follow(0), 2)).map(follow)) {
    for (const tensor of entries(field(graph, 0)).map(follow)) {
      for (const size of entries(field(tensor, 7))) if (copy.readInt32LE(size) === -1) copy.writeInt32LE(1, size);
    }
  }
  return copy;
}

mkdirSync(folder, { recursive: true });
for (const { file, url, sha256, prepared } of MODELS) {
  const path = join(folder, file);
  if (existsSync(path) && checksum(readFileSync(path)) === prepared) continue;
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${file} could not be downloaded: ${response.status}`);
  let content = new Uint8Array(await response.arrayBuffer());
  if (url.endsWith('.task')) {
    const bundle = new Blob([content]);
    content = await readEntry(bundle, (await listEntries(bundle)).find((entry) => entry.path === file));
  }
  if (checksum(content) !== sha256) throw new Error(`${file} does not match its expected checksum`);
  const model = withFixedBatch(content);
  if (checksum(model) !== prepared) throw new Error(`${file} was not prepared as expected: ${checksum(model)}`);
  writeFileSync(path, model);
}

for (const { file, url, sha256, parts } of BACKGROUND_MODELS) {
  const paths = parts === 1 ? [join(folder, file)] : Array.from({ length: parts }, (_, i) => join(folder, `${file}.${i}`));
  if (paths.every((path) => existsSync(path)) && checksum(Buffer.concat(paths.map((path) => readFileSync(path)))) === sha256) continue;
  console.log(`Downloading ${file}, only this time`);
  const response = await fetch(url, { signal: AbortSignal.timeout(900_000) });
  if (!response.ok) throw new Error(`${file} could not be downloaded: ${response.status}`);
  const content = new Uint8Array(await response.arrayBuffer());
  if (checksum(content) !== sha256) throw new Error(`${file} does not match its expected checksum`);
  const size = Math.ceil(content.length / parts);
  paths.forEach((path, i) => writeFileSync(path, content.subarray(i * size, (i + 1) * size)));
}
