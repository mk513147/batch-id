import type { Crop, OutputFormat, Size } from '@batch-id/contracts';
import { type Analysis, analysePhoto, type CropRules } from './analysis.ts';
import { FaceFinder } from './faces.ts';
import { PhotoError } from './photo-file.ts';
import { renderPhoto, renderView } from './render.ts';

/** Enough detail for the face models, whose inputs are at most 256 pixels wide, and for previews. */
const WORKING_SIZE = 1280;

export interface AnalyseRequest {
  name: 'analyse';
  file: Blob;
  rules: CropRules;
  /** Chosen by the user: look only here. */
  area?: Crop | undefined;
  /** Whether to give the view of the crop as well. */
  withView?: boolean | undefined;
}

export type OutputOptions = Size & {
  dpi: number;
  format: OutputFormat;
  /** The mask from the background remover for the same crop, and a colour like #ffffff or `transparent`. */
  background?: { mask: Blob; colour: string } | undefined;
};

export interface RenderRequest {
  name: 'render';
  file: Blob;
  crop: Crop;
  output: OutputOptions;
}

/** The crop as the background remover takes it. */
export interface ViewRequest {
  name: 'view';
  file: Blob;
  crop: Crop;
}

export type Request = { name: 'load' } | AnalyseRequest | RenderRequest | ViewRequest;
/** `preview` is a small JPEG for the screen, never used to make the final photo. */
export type Analysed = Analysis & { preview: Blob; view: Blob | null };

let finder: Promise<FaceFinder> | undefined;

export async function process(request: Request): Promise<Analysed | Blob | undefined> {
  if (request.name === 'render' || request.name === 'view') {
    const photo = await decode(request.file);
    try {
      return await (request.name === 'view' ? renderView(photo, request.crop) : renderPhoto(photo, request.crop, request.output));
    } finally {
      release(photo);
    }
  }
  finder ??= FaceFinder.load();
  // A failed download can be tried again.
  finder.catch(() => (finder = undefined));
  const faces = await finder;
  if (request.name === 'load') return undefined;

  const photo = await decode(request.file);
  const size = { width: photo.width, height: photo.height };
  const scale = Math.min(1, WORKING_SIZE / Math.max(size.width, size.height));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(size.width * scale)), Math.max(1, Math.round(size.height * scale)));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  try {
    const analysis = await analysePhoto(size, pixels, request.rules, faces, request.area);
    const view = request.withView ? await renderView(photo, analysis.crop) : null;
    return { ...analysis, view, preview: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 }) };
  } finally {
    release(photo);
  }
}

type Decoded = ImageBitmap | OffscreenCanvas;

/** Applies the EXIF orientation, converts colour profiles to sRGB and makes transparent areas white. */
async function decode(file: Blob): Promise<Decoded> {
  let photo: ImageBitmap;
  try {
    photo = await createImageBitmap(file);
  } catch {
    throw new PhotoError('unreadable');
  }
  const [first] = new Uint8Array(await file.slice(0, 1).arrayBuffer());
  const isJpeg = first === 0xff;
  if (isJpeg) return photo;
  const canvas = new OffscreenCanvas(photo.width, photo.height);
  const context = canvas.getContext('2d')!;
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(photo, 0, 0);
  photo.close();
  return canvas;
}

/** Frees the memory at once, instead of whenever the browser gets to it. */
function release(photo: Decoded): void {
  if ('close' in photo) photo.close();
  else photo.width = photo.height = 0;
}
