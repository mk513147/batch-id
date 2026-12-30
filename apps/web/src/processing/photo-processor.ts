import type { Crop } from '@batch-id/contracts';
import type { CropRules } from './analysis.ts';
import { MAX_PIXELS, PhotoError, readPhotoHeader, type PhotoProblem } from './photo-file.ts';
import type { Analysed, RenderRequest, Request } from './process.ts';

/** The part of Worker that is used here. */
export type PhotoWorker = Pick<Worker, 'postMessage' | 'onmessage' | 'onerror' | 'terminate'>;

interface Job {
  request: Request;
  pixels: number;
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
}

/** False in browsers too old to process photos, such as Safari before 16.4. */
export const canProcessPhotos = () => 'OffscreenCanvas' in globalThis && 'DecompressionStream' in globalThis;

/** Leaves a processor for the page itself. More than three would mostly cost memory. */
const defaultWorkers = () => Math.min(3, Math.max(1, navigator.hardwareConcurrency - 1));

/** Processes photos on this device, a few at a time, without blocking the page. */
export class PhotoProcessor {
  private readonly waiting: Job[] = [];
  private readonly idle: PhotoWorker[] = [];
  private readonly running = new Map<PhotoWorker, Job>();
  private readonly startWorker: () => PhotoWorker;
  private readonly maxWorkers: number;

  constructor(
    startWorker = (): PhotoWorker => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
    maxWorkers = defaultWorkers(),
  ) {
    this.startWorker = startWorker;
    this.maxWorkers = maxWorkers;
  }

  /** Downloads the face models, about 6 MB on the first visit. */
  load(signal?: AbortSignal): Promise<void> {
    return this.add({ name: 'load' }, 0, signal);
  }

  /** Finds the face and proposes a crop. Rejects with a PhotoError. */
  async analyse(file: Blob, rules: CropRules, options: { area?: Crop; withView?: boolean; signal?: AbortSignal } = {}): Promise<Analysed> {
    const pixels = await countPixels(file);
    return this.add({ name: 'analyse', file, rules, area: options.area, withView: options.withView }, pixels, options.signal);
  }

  /** The crop as the background remover takes it. Rejects with a PhotoError. */
  async view(file: Blob, crop: Crop, signal?: AbortSignal): Promise<Blob> {
    return this.add({ name: 'view', file, crop }, await countPixels(file), signal);
  }

  /** Makes the final photo from the original. Rejects with a PhotoError. */
  async render(file: Blob, crop: Crop, output: RenderRequest['output'], signal?: AbortSignal): Promise<Blob> {
    return this.add({ name: 'render', file, crop, output }, await countPixels(file), signal);
  }

  /** Ends the work and frees its memory. The processor can be used again. */
  stop(): void {
    const jobs = [...this.waiting.splice(0), ...this.running.values()];
    for (const worker of [...this.idle.splice(0), ...this.running.keys()]) worker.terminate();
    this.running.clear();
    for (const job of jobs) job.reject(new DOMException('Stopped', 'AbortError'));
  }

  private add<T>(request: Request, pixels: number, signal: AbortSignal | undefined): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const job: Job = { request, pixels, resolve: resolve as Job['resolve'], reject };
      this.waiting.push(job);
      signal?.addEventListener('abort', () => {
        const index = this.waiting.indexOf(job);
        if (index >= 0) this.waiting.splice(index, 1);
        // A photo already being processed is finished, and its result dropped.
        reject(signal.reason);
      });
      this.next();
    });
  }

  private next(): void {
    for (let job; (job = this.waiting[0]); ) {
      const busy = [...this.running.values()].reduce((sum, { pixels }) => sum + pixels, 0);
      // Decoded photos are large. Together, they never take more memory than the largest one allowed.
      if (this.running.size >= this.maxWorkers || busy + job.pixels > MAX_PIXELS) return;
      this.waiting.shift();
      this.start(this.idle.pop() ?? this.startWorker(), job);
    }
  }

  private start(worker: PhotoWorker, job: Job): void {
    this.running.set(worker, job);
    worker.onmessage = ({ data }: MessageEvent<{ result?: unknown; problem?: PhotoProblem }>) => {
      this.running.delete(worker);
      this.idle.push(worker);
      if (data.problem) job.reject(new PhotoError(data.problem));
      else job.resolve(data.result);
      this.next();
    };
    // The worker itself failed, for example because memory ran out. The next photo gets a new one.
    worker.onerror = () => {
      this.running.delete(worker);
      const index = this.idle.indexOf(worker);
      if (index >= 0) this.idle.splice(index, 1);
      worker.terminate();
      job.reject(new PhotoError('failed'));
      this.next();
    };
    worker.postMessage(job.request);
  }
}

async function countPixels(file: Blob): Promise<number> {
  const { width, height } = readPhotoHeader(new Uint8Array(await file.arrayBuffer()));
  return width * height;
}
