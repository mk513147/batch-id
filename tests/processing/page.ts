/** Runs in the browser. Gives the tests access to the web app's photo processing. */
import type { Crop, Size } from '@batch-id/contracts';
import type { CutoutModel } from '../../apps/web/src/processing/background-models.ts';
import { BackgroundRemover, faceIn, isClear, type CutRequest } from '../../apps/web/src/processing/background-remover.ts';
import { PhotoError } from '../../apps/web/src/processing/photo-file.ts';
import { PhotoProcessor, type PhotoWorker } from '../../apps/web/src/processing/photo-processor.ts';
import { process, type RenderRequest, type Request } from '../../apps/web/src/processing/process.ts';
import { openArchive } from '../../apps/web/src/processing/zip.ts';

const RULES = { width: 413, height: 531, eyeLine: 0.46, headHeight: 0.74 };
const OUTPUT = { width: 413, height: 531, dpi: 300, format: 'png' } as const;

// Playwright's WebKit for Windows has no OffscreenCanvas, unlike Safari since 16.4. This lets the rest of the
// code run there, on the page instead of in a worker.
const usesWorkers = 'OffscreenCanvas' in window;
if (!usesWorkers) {
  const create = function (width: number, height: number) {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    return Object.assign(canvas, {
      convertToBlob: ({ type, quality }: ImageEncodeOptions) =>
        new Promise((resolve) => canvas.toBlob(resolve, type, quality)),
    });
  };
  Object.assign(window, { OffscreenCanvas: create });
}
function pageWorker(): PhotoWorker {
  const worker: PhotoWorker = {
    onmessage: null,
    onerror: null,
    terminate: () => undefined,
    postMessage: (request: Request) => {
      const reply = (data: unknown) => worker.onmessage!.call(worker as Worker, { data } as MessageEvent);
      process(request).then(
        (result) => reply({ result }),
        (error) => reply({ problem: error instanceof PhotoError ? error.reason : 'failed' }),
      );
    },
  };
  return worker;
}

const processor = usesWorkers ? new PhotoProcessor() : new PhotoProcessor(pageWorker, 1);
const get = async (path: string) => {
  const response = await fetch(`/files/${encodeURI(path)}`);
  if (!response.ok) throw new Error(`${path} is missing`);
  return response.blob();
};
const pixelsOf = async (photo: Blob) => {
  const bitmap = await createImageBitmap(photo);
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, bitmap.width, bitmap.height);
};

const remover = new BackgroundRemover();
const asText = (file: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]!);
    reader.readAsDataURL(file);
  });

const page = {
  usesWorkers,
  async analyse(path: string, area?: Crop) {
    const { preview, ...analysis } = await processor.analyse(await get(path), RULES, area ? { area } : {});
    const { width, height } = await pixelsOf(preview);
    return { ...analysis, view: null, preview: { type: preview.type, width, height } };
  },
  async analyseAll(paths: string[]) {
    return Object.fromEntries(await Promise.all(paths.map(async (path) => [path, await page.analyse(path)])));
  },
  async problemWith(path: string): Promise<string> {
    try {
      await processor.analyse(await get(path), RULES);
      return 'none';
    } catch (error) {
      return error instanceof PhotoError ? error.reason : String(error);
    }
  },
  /** The final photo as text, and how far it is from another one: the mean difference of all values. */
  async render(path: string, crop: Crop, options: Partial<RenderRequest['output']> = {}, compareWith?: string) {
    const photo = await processor.render(await get(path), crop, { ...OUTPUT, ...options });
    const pixels = await pixelsOf(photo);
    let difference: number | undefined;
    if (compareWith) {
      const other = await pixelsOf(await get(compareWith));
      difference = pixels.data.reduce((sum, value, i) => sum + Math.abs(value - other.data[i]!), 0) / (pixels.data.length * 0.75);
    }
    const bytes = new Uint8Array(await photo.arrayBuffer());
    const { width, height, data } = pixels;
    return { type: photo.type, width, height, corner: [...data.slice(0, 3)], start: [...bytes.slice(0, 80)], difference };
  },
  /**
   * Replaces the background. Returns the four corners of the finished photo, how much of the middle of the face is
   * unchanged, and how much of the photo the person fills.
   */
  async replace(path: string, model: CutoutModel, colour: string, shape: Size = { width: 413, height: 531 }) {
    const file = await get(path);
    const { crop, face } = await processor.analyse(file, { ...RULES, ...shape });
    const input = await processor.view(file, crop);
    const start = performance.now();
    const cut = await remover.cut({ model, photo: input, face: faceIn(crop, face!) });
    const seconds = (performance.now() - start) / 1000;
    const original = await pixelsOf(await processor.render(file, crop, { ...OUTPUT, ...shape }));
    const photo = await processor.render(file, crop, { ...OUTPUT, ...shape, background: { mask: cut.mask, colour } });
    const { data, width, height } = await pixelsOf(photo);
    const mask = await pixelsOf(cut.mask);
    const at = (x: number, y: number) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
    let same = 0;
    for (let y = 0; y < 60; y++) {
      for (let x = 0; x < 60; x++) {
        const i = ((Math.round(height * 0.5) + y - 30) * width + Math.round(width / 2) + x - 30) * 4;
        if ([0, 1, 2].every((c) => data[i + c] === original.data[i + c])) same++;
      }
    }
    return {
      seconds,
      type: cut.preview.type,
      size: [width, height],
      corners: [at(2, 2), at(width - 3, 2)],
      faceKept: cut.faceKept,
      clear: isClear(cut.faceKept),
      sameFace: same / 3600,
      person: mask.data.reduce((sum, value, i) => sum + (i % 4 === 0 ? value : 0), 0) / 255 / (mask.width * mask.height),
      severalCores: crossOriginIsolated,
    };
  },
  /** How much of the person the model finds in this part of the photo. */
  async faceKept(path: string, face: NonNullable<CutRequest['face']>) {
    const file = await get(path);
    const { crop } = await processor.analyse(file, RULES);
    return (await remover.cut({ model: 'small', photo: await processor.view(file, crop), face })).faceKept;
  },
  /** Takes a photo through every step, one at a time. Returns the milliseconds of each, and the finished photo. */
  async measure(path: string, model: CutoutModel, colour: string) {
    const file = await get(path);
    const times: Record<string, number> = {};
    const timed = async <T>(step: string, work: Promise<T>) => {
      const start = performance.now();
      const result = await work;
      times[step] = performance.now() - start;
      return result;
    };
    const { crop, face, flags } = await timed('find face', processor.analyse(file, RULES));
    const input = await timed('cutout input', processor.view(file, crop));
    const middle = face && faceIn(crop, face);
    const cut = await timed('cutout', remover.cut({ model, photo: input, face: middle }));
    const photo = await timed('save', processor.render(file, crop, { ...OUTPUT, background: { mask: cut.mask, colour } }));
    const original = await processor.render(file, crop, OUTPUT);
    const [before, after, seen, mask] = await Promise.all([original, photo, input, cut.mask].map(asText));
    return { times, crop, flags, faceKept: cut.faceKept, face: middle, before: before!, after: after!, seen: seen!, mask: mask! };
  },
  async archive(path: string) {
    const { photos, rejected } = await openArchive(await get(path), { maxFileBytes: 25e6, maxTotalBytes: 1e9 });
    const faces = [];
    for (const photo of photos) {
      const analysis = await processor.analyse(new Blob([await photo.read()]), RULES);
      faces.push({ name: photo.name, faceCount: analysis.faceCount });
    }
    return { faces, rejected };
  },
  /** Processes a photo again and again for some time, and counts. */
  async countFor(path: string, milliseconds: number) {
    const file = await get(path);
    await processor.analyse(file, RULES);
    const end = performance.now() + milliseconds;
    let photos = 0;
    const work = async () => {
      while (performance.now() < end) {
        await processor.analyse(file, RULES);
        photos++;
      }
    };
    await Promise.all([work(), work(), work()]);
    return { photos, hidden: document.hidden };
  },
};
export type TestPage = typeof page;
Object.assign(window, { page });
