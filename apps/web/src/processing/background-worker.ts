/** Finds the person in a photo. Runs in a worker of its own, one for each model. */
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import script from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { MODEL_FILES, type CutoutModel } from './background-models.ts';
import type { CutRequest, CutResult } from './background-remover.ts';
import { contextOf, cutOut } from './cutout.ts';

const absolute = (address: string) => new URL(address, self.location.origin).href;
env.wasm.wasmPaths = { mjs: absolute(script), wasm: absolute(wasm) };
// Several cores need the two Cross-Origin headers in public/_headers. Leaves one core for the page.
env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, navigator.hardwareConcurrency - 1)) : 1;

const NORMAL: Record<CutoutModel, { mean: number[]; deviation: number[] }> = {
  small: { mean: [0.5, 0.5, 0.5], deviation: [0.5, 0.5, 0.5] },
  large: { mean: [0.485, 0.456, 0.406], deviation: [0.229, 0.224, 0.225] },
};
const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

let session: Promise<InferenceSession> | undefined;

async function load(model: CutoutModel): Promise<InferenceSession> {
  const parts: Uint8Array[] = [];
  let received = 0;
  const files = MODEL_FILES[model];
  for (const [index, file] of files.entries()) {
    const answer = await fetch(file);
    if (!answer.ok) throw new Error(`The model could not be loaded: ${answer.status}`);
    const part = new Uint8Array(await answer.arrayBuffer());
    parts.push(part);
    received += part.length;
    self.postMessage({ progress: (index + 1) / files.length });
  }
  const content = new Uint8Array(received);
  for (let at = 0, part; (part = parts.shift()); at += part.length) content.set(part, at);
  // On the processor. On some graphics cards the result has holes, without any error.
  return InferenceSession.create(content, { executionProviders: ['wasm'], logSeverityLevel: 3 });
}

/** The share of the person around the face, or 1 if there is no face to check. */
function faceKept(mask: Float32Array, width: number, height: number, face: CutRequest['face']): number {
  if (!face) return 1;
  let [sum, count] = [0, 0];
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const across = (x + 0.5) / width - face.x;
      const down = (y + 0.5) / height - face.y;
      if ((across / face.radiusX) ** 2 + (down / face.radiusY) ** 2 > 1) continue;
      sum += mask[i]!;
      count++;
    }
  }
  return count > 0 ? sum / count : 1;
}

async function cut({ model, photo, face }: CutRequest, loaded: InferenceSession): Promise<CutResult> {
  const bitmap = await createImageBitmap(photo);
  const { width, height } = bitmap;
  const context = contextOf(width, height);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const image = context.getImageData(0, 0, width, height);
  const { mean, deviation } = NORMAL[model];
  const count = width * height;
  const values = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++) values[c * count + i] = (image.data[i * 4 + c]! / 255 - mean[c]!) / deviation[c]!;
  }
  const input = new Tensor('float32', values, [1, 3, height, width]);
  const output = (await loaded.run({ [loaded.inputNames[0]!]: input }))[loaded.outputNames.at(-1)!]!;
  const found = output.data as Float32Array;
  // The large model leaves out the last step, which brings the values between 0 and 1.
  const mask = model === 'large' ? found.map(sigmoid) : found.slice();
  input.dispose();
  output.dispose();

  const grey = new ImageData(width, height);
  for (let i = 0; i < count; i++) {
    grey.data[i * 4] = grey.data[i * 4 + 1] = grey.data[i * 4 + 2] = mask[i]! * 255;
    grey.data[i * 4 + 3] = 255;
  }
  context.putImageData(grey, 0, 0);
  const maskFile = await context.canvas.convertToBlob({ type: 'image/png' });
  await cutOut(image, maskFile);
  context.putImageData(image, 0, 0);
  // Browsers that cannot make WebP files make a PNG.
  const preview = await context.canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
  return { mask: maskFile, preview, faceKept: faceKept(mask, width, height, face) };
}

self.onmessage = async ({ data }: MessageEvent<CutRequest>) => {
  let loaded: InferenceSession;
  try {
    session ??= load(data.model);
    loaded = await session;
  } catch {
    // Can be tried again.
    session = undefined;
    self.postMessage({ problem: 'unavailable' });
    return;
  }
  try {
    self.postMessage({ result: await cut(data, loaded) });
  } catch {
    self.postMessage({ problem: 'failed' });
  }
};
