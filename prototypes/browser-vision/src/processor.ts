import type { Crop, Size } from '../../../packages/contracts/src/crop.ts';
import { type Analysis, analysePhoto, type Preset } from './analysis.ts';
import { createCanvas } from './canvas.ts';
import { isComplete } from './complete.ts';
import { FaceFinder } from './faces.ts';
import { renderPhoto } from './render.ts';

const WORKING_SIZE = 1280;
let finder: Promise<FaceFinder> | undefined;

export function load(): Promise<FaceFinder> {
  finder ??= FaceFinder.load('/litert/', '/models/');
  return finder;
}

export interface Times {
  decode: number;
  analyse: number;
}

export async function analyseFile(file: Blob, preset: Preset): Promise<Analysis & { times: Times }> {
  const faces = await load();
  const started = performance.now();
  if (!isComplete(new Uint8Array(await file.arrayBuffer()))) throw new Error('incomplete file');
  // Applies the EXIF orientation and converts colour profiles to sRGB.
  const photo = await createImageBitmap(file);
  const scale = Math.min(1, WORKING_SIZE / Math.max(photo.width, photo.height));
  const { canvas, context } = createCanvas(Math.round(photo.width * scale), Math.round(photo.height * scale));
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const size = { width: photo.width, height: photo.height };
  photo.close();
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const decoded = performance.now();
  const analysis = await analysePhoto(size, pixels, preset, faces);
  return { ...analysis, times: { decode: decoded - started, analyse: performance.now() - decoded } };
}

export async function renderFile(file: Blob, crop: Crop, size: Size, dpi: number, format: 'jpeg' | 'png') {
  const started = performance.now();
  const photo = await createImageBitmap(file);
  const content = await renderPhoto(photo, crop, size, dpi, format);
  photo.close();
  return { content, time: performance.now() - started };
}
