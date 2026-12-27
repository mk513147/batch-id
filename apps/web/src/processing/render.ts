/** Makes the finished photo. */
import { TRANSPARENT, type Crop, type Size } from '@batch-id/contracts';
import { crc32 } from './crc32.ts';
import { cutOut, fill } from './cutout.ts';
import type { OutputOptions } from './process.ts';

const MARGIN = 4;
/** Shrinking a crop at least this much hides the slight softening of the much faster canvas. */
const SOFTENING_HIDDEN = 2.5;
const STEPS = 1024;

export async function renderPhoto(
  photo: ImageBitmap | OffscreenCanvas,
  crop: Crop,
  { dpi, format, background, ...size }: OutputOptions,
): Promise<Blob> {
  const straight = straighten(photo, crop, size);

  const output = new OffscreenCanvas(size.width, size.height);
  const finished = resize(straight, size);
  if (background) {
    await cutOut(finished, background.mask);
    if (background.colour !== TRANSPARENT) fill(finished, background.colour);
  }
  output.getContext('2d')!.putImageData(finished, 0, 0);
  // Chrome halves the colour resolution of JPEG files below quality 1.
  const blob = await output.convertToBlob({ type: `image/${format}`, quality: 1 });
  const content = new Uint8Array(await blob.arrayBuffer());
  return new Blob([format === 'png' ? pngWithDpi(content, dpi) : jpegWithDpi(content, dpi)], { type: blob.type });
}

function straighten(photo: ImageBitmap | OffscreenCanvas, crop: Crop, size: Size): ImageData {
  const width = Math.max(1, Math.round(crop.width));
  const height = Math.max(1, Math.round(crop.height));
  if (crop.angle !== 0 && crop.height < size.height * SOFTENING_HIDDEN) return turnSharply(photo, crop, width, height);
  const canvas = new OffscreenCanvas(width + 2 * MARGIN, height + 2 * MARGIN);
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  context.translate(canvas.width / 2, canvas.height / 2);
  context.scale(width / crop.width, height / crop.height);
  context.rotate((-crop.angle * Math.PI) / 180);
  context.drawImage(photo, -crop.centreX, -crop.centreY);
  return context.getImageData(MARGIN, MARGIN, width, height);
}

/** Turns the crop with a Lanczos filter, which keeps detail that the canvas would soften. */
function turnSharply(photo: ImageBitmap | OffscreenCanvas, crop: Crop, width: number, height: number): ImageData {
  const turn = (crop.angle * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const reachX = (crop.width * Math.abs(cos) + crop.height * Math.abs(sin)) / 2 + MARGIN;
  const reachY = (crop.width * Math.abs(sin) + crop.height * Math.abs(cos)) / 2 + MARGIN;
  const left = Math.max(0, Math.floor(crop.centreX - reachX));
  const top = Math.max(0, Math.floor(crop.centreY - reachY));
  const across = Math.min(photo.width, Math.ceil(crop.centreX + reachX)) - left;
  const down = Math.min(photo.height, Math.ceil(crop.centreY + reachY)) - top;
  const context = new OffscreenCanvas(across, down).getContext('2d', { willReadFrequently: true })!;
  context.drawImage(photo, -left, -top);
  const { data } = context.getImageData(0, 0, across, down);
  const result = new ImageData(width, height);
  const inside = (value: number, length: number) => Math.min(Math.max(value, 0), length - 1);
  // Weights for each position between two pixels, in steps far too small to see.
  const weights = Array.from({ length: STEPS + 1 }, (_, step) => {
    const values = Float64Array.from({ length: 6 }, (_, i) => lanczos(i - 2 - step / STEPS));
    const total = values.reduce((sum, value) => sum + value, 0);
    return values.map((value) => value / total);
  });
  for (let y = 0, to = 0; y < height; y++) {
    for (let x = 0; x < width; x++, to += 4) {
      const alongX = ((x + 0.5) / width - 0.5) * crop.width;
      const alongY = ((y + 0.5) / height - 0.5) * crop.height;
      const sourceX = crop.centreX - left - 0.5 + alongX * cos - alongY * sin;
      const sourceY = crop.centreY - top - 0.5 + alongX * sin + alongY * cos;
      const column = Math.floor(sourceX);
      const row = Math.floor(sourceY);
      const weightsX = weights[Math.round((sourceX - column) * STEPS)]!;
      const weightsY = weights[Math.round((sourceY - row) * STEPS)]!;
      let [r, g, b] = [0, 0, 0];
      for (let j = 0; j < 6; j++) {
        const line = inside(row + j - 2, down) * across;
        for (let i = 0; i < 6; i++) {
          const from = (line + inside(column + i - 2, across)) * 4;
          const weight = weightsX[i]! * weightsY[j]!;
          r += data[from]! * weight;
          g += data[from + 1]! * weight;
          b += data[from + 2]! * weight;
        }
      }
      result.data[to] = r;
      result.data[to + 1] = g;
      result.data[to + 2] = b;
      result.data[to + 3] = 255;
    }
  }
  return result;
}

/** Lanczos resizing, one direction after the other, with the same filter as Pillow. */
function resize(image: ImageData, size: Size): ImageData {
  const { data, width, height } = image;
  const across = filters(width, size.width);
  const down = filters(height, size.height);
  const narrow = new Float32Array(size.width * height * 3);
  for (let y = 0, to = 0; y < height; y++) {
    for (const { start, weights } of across) {
      let [r, g, b] = [0, 0, 0];
      for (let i = 0, from = (y * width + start) * 4; i < weights.length; i++, from += 4) {
        const weight = weights[i]!;
        r += data[from]! * weight;
        g += data[from + 1]! * weight;
        b += data[from + 2]! * weight;
      }
      narrow[to++] = r;
      narrow[to++] = g;
      narrow[to++] = b;
    }
  }
  const result = new ImageData(size.width, size.height);
  const stride = size.width * 3;
  down.forEach(({ start, weights }, y) => {
    for (let x = 0; x < size.width; x++) {
      const to = (y * size.width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        let sum = 0;
        for (let i = 0; i < weights.length; i++) sum += narrow[(start + i) * stride + x * 3 + channel]! * weights[i]!;
        result.data[to + channel] = sum;
      }
      result.data[to + 3] = 255;
    }
  });
  return result;
}

function filters(from: number, to: number): { start: number; weights: Float32Array }[] {
  const scale = from / to;
  const spread = Math.max(scale, 1);
  return Array.from({ length: to }, (_, i) => {
    const centre = (i + 0.5) * scale;
    const start = Math.max(0, Math.floor(centre - 3 * spread + 0.5));
    const end = Math.min(from, Math.floor(centre + 3 * spread + 0.5));
    const weights = Float32Array.from({ length: end - start }, (_, j) => lanczos((start + j + 0.5 - centre) / spread));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    return { start, weights: weights.map((weight) => weight / total) };
  });
}

function lanczos(x: number): number {
  if (x === 0) return 1;
  if (Math.abs(x) >= 3) return 0;
  const p = Math.PI * x;
  return (3 * Math.sin(p) * Math.sin(p / 3)) / (p * p);
}

function jpegWithDpi(file: Uint8Array, dpi: number): Uint8Array<ArrayBuffer> {
  const header = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255, 0, 0];
  const existing = file[2] === 0xff && file[3] === 0xe0 ? 2 + (file[4]! << 8) + file[5]! : 0;
  return joined(file.subarray(0, 2), Uint8Array.from(header), file.subarray(2 + existing));
}

function pngWithDpi(file: Uint8Array, dpi: number): Uint8Array<ArrayBuffer> {
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4);
  view.setUint32(8, Math.round(dpi / 0.0254));
  view.setUint32(12, Math.round(dpi / 0.0254));
  chunk[16] = 1;
  view.setUint32(17, crc32(chunk.subarray(4, 17)));
  // The signature and the first chunk always take 33 bytes.
  return joined(file.subarray(0, 33), chunk, file.subarray(33));
}

function joined(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
