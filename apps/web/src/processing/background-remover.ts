import type { Crop } from '@batch-id/contracts';
import type { CutoutModel } from './background-models.ts';
import type { Face } from './faces.ts';

export interface CutRequest {
  model: CutoutModel;
  /** The crop, in the size that `inputSize` gives. */
  photo: Blob;
  /** An ellipse that must belong to the person, in shares of the width and height. */
  face: { x: number; y: number; radiusX: number; radiusY: number } | null;
}

export interface CutResult {
  /** A grey picture: white where the person is. */
  mask: Blob;
  /** The person without the background, for the screen. */
  preview: Blob;
  /** How much of the face ellipse was kept, from 0 to 1. */
  faceKept: number;
}

/** The middle of the face, without its edges, in shares of the crop's width and height. */
export function faceIn(crop: Crop, { leftEye, rightEye, chin }: Pick<Face, 'leftEye' | 'rightEye' | 'chin'>): NonNullable<CutRequest['face']> {
  const eyes = [(leftEye[0] + rightEye[0]) / 2, (leftEye[1] + rightEye[1]) / 2] as const;
  const turn = (crop.angle * Math.PI) / 180;
  const [x, y] = [(eyes[0] + chin[0]) / 2 - crop.centreX, (eyes[1] + chin[1]) / 2 - crop.centreY];
  const radius = Math.hypot(eyes[0] - chin[0], eyes[1] - chin[1]) * 0.45;
  return {
    x: (x * Math.cos(turn) + y * Math.sin(turn)) / crop.width + 0.5,
    y: (y * Math.cos(turn) - x * Math.sin(turn)) / crop.height + 0.5,
    radiusX: radius / crop.width,
    radiusY: radius / crop.height,
  };
}

/** Whether a cutout has the whole face. Good cutouts in the test photos keep at least 0.93, and a bad one 0.28. */
export const isClear = (faceKept: number) => faceKept >= 0.85;

/** `unavailable`: the model could not be loaded, so no photo would work. */
export class BackgroundError extends Error {
  readonly reason: 'unavailable' | 'failed';
  constructor(reason: 'unavailable' | 'failed') {
    super(reason);
    this.reason = reason;
  }
}

/** The part of Worker that is used here. */
export type BackgroundWorker = Pick<Worker, 'postMessage' | 'onmessage' | 'onerror' | 'terminate'>;

type Message = { result?: CutResult; problem?: 'unavailable' | 'failed'; progress?: number };

/** The large model takes much memory, which is given back when it has not been used for this long. */
const IDLE_MS = 60_000;

/** Removes backgrounds on this device, one photo at a time, because each uses several processor cores. */
export class BackgroundRemover {
  /** Called while the large model is downloaded, with a share from 0 to 1. */
  onProgress: (share: number) => void = () => undefined;
  private readonly workers = new Map<CutoutModel, BackgroundWorker>();
  private readonly startWorker: () => BackgroundWorker;
  private last: Promise<unknown> = Promise.resolve();
  private life = new AbortController();
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(
    startWorker = (): BackgroundWorker => new Worker(new URL('./background-worker.ts', import.meta.url), { type: 'module' }),
  ) {
    this.startWorker = startWorker;
  }

  /** Rejects with a BackgroundError, or an AbortError after `stop`. */
  cut(request: CutRequest): Promise<CutResult> {
    const { signal } = this.life;
    const result = this.last.then(() => this.run(request, signal));
    this.last = result.catch(() => undefined);
    return result;
  }

  /** Ends the work and frees its memory. The remover can be used again. */
  stop(): void {
    this.life.abort(new DOMException('Stopped', 'AbortError'));
    this.life = new AbortController();
    clearTimeout(this.idle);
    for (const model of this.workers.keys()) this.end(model);
    this.last = Promise.resolve();
  }

  private end(model: CutoutModel) {
    this.workers.get(model)?.terminate();
    this.workers.delete(model);
  }

  private run(request: CutRequest, signal: AbortSignal): Promise<CutResult> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const { model } = request;
      const worker = this.workers.get(model) ?? this.startWorker();
      this.workers.set(model, worker);
      if (model === 'large') clearTimeout(this.idle);
      const stopped = () => reject(signal.reason);
      signal.addEventListener('abort', stopped);
      const finish = () => {
        signal.removeEventListener('abort', stopped);
        if (model === 'large') this.idle = setTimeout(() => this.end('large'), IDLE_MS);
      };
      worker.onmessage = ({ data }: MessageEvent<Message>) => {
        if (data.progress !== undefined) {
          if (model === 'large') this.onProgress(data.progress);
          return;
        }
        finish();
        if (data.result) resolve(data.result);
        else reject(new BackgroundError(data.problem ?? 'failed'));
      };
      // The worker itself failed, for example because memory ran out. The next photo gets a new one.
      worker.onerror = () => {
        finish();
        this.end(model);
        reject(new BackgroundError('failed'));
      };
      worker.postMessage(request);
    });
  }
}
