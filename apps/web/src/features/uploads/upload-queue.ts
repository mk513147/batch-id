import type { Rejection, Upload } from '@batch-id/contracts';
import { ApiClientError, errorMessage, type ClientErrorCode } from '../../lib/api-client.ts';
import type { SendOptions } from './send-file.ts';

const MAX_PARALLEL = 3;
/** Waits before each automatic retry. After the last one, the user decides. */
const RETRY_DELAYS_MS = [2_000, 10_000];
const TRANSIENT = new Set<ClientErrorCode>(['NETWORK', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED', 'UNAUTHENTICATED', 'INTERNAL_ERROR']);

export interface QueueItem {
  /** Also the upload key, so every retry of a file is recognised by the API and never charged twice. */
  key: string;
  name: string;
  status: 'waiting' | 'uploading' | 'failed' | 'rejected';
  /** From 0 to 1. */
  progress: number;
  error?: string | undefined;
  /** Set when the file was refused without sending it. */
  rejection?: Rejection | undefined;
}

export interface QueueDependencies {
  send: (options: Omit<SendOptions, 'batchId'>) => Promise<Upload>;
  /** Tells the API to release what a stopped upload was holding. */
  cancel: (key: string) => Promise<unknown>;
  /** Renews the session after a failure, in case it expired. */
  refreshSession: () => Promise<unknown>;
  /** Receives each file the API has accepted or rejected. It then leaves the queue. */
  onDone: (upload: Upload) => void;
}

/** Ends early if the upload is cancelled, so the next file can start. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Uploads files a few at a time, with retries. A small store, so React can subscribe to it. */
export class UploadQueue {
  private items: readonly QueueItem[] = [];
  private readonly files = new Map<string, File>();
  private readonly running = new Map<string, AbortController>();
  private readonly listeners = new Set<() => void>();
  private readonly deps: QueueDependencies;

  constructor(deps: QueueDependencies) {
    this.deps = deps;
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  readonly getItems = () => this.items;

  add(files: { file: File; rejection?: Rejection | undefined }[]) {
    const added = files.map(({ file, rejection }): QueueItem => {
      const key = crypto.randomUUID();
      if (!rejection) this.files.set(key, file);
      return { key, name: file.name, status: rejection ? 'rejected' : 'waiting', progress: 0, rejection };
    });
    this.update([...this.items, ...added]);
    this.startNext();
  }

  retry(key: string) {
    this.patch(key, { status: 'waiting', progress: 0, error: undefined });
    this.startNext();
  }

  /** Stops an upload and removes it from the list. */
  async cancel(key: string) {
    const started = this.items.find((item) => item.key === key)?.status !== 'waiting' && this.files.has(key);
    this.running.get(key)?.abort();
    this.remove(key);
    if (started) await this.deps.cancel(key);
  }

  /** Stops everything, for example when the user leaves the page. */
  async cancelAll() {
    await Promise.allSettled([...this.files.keys()].map((key) => this.cancel(key)));
  }

  private startNext() {
    for (const item of this.items) {
      if (this.running.size >= MAX_PARALLEL) return;
      if (item.status === 'waiting' && !this.running.has(item.key)) void this.run(item.key);
    }
  }

  private async run(key: string) {
    const file = this.files.get(key);
    if (!file) return;
    const controller = new AbortController();
    this.running.set(key, controller);
    this.patch(key, { status: 'uploading' });
    try {
      const upload = await this.sendWithRetries(key, file, controller.signal);
      if (!controller.signal.aborted) {
        this.deps.onDone(upload);
        this.remove(key);
      }
    } catch (error) {
      if (!controller.signal.aborted) this.patch(key, { status: 'failed', error: errorMessage(error) });
    } finally {
      this.running.delete(key);
      this.startNext();
    }
  }

  private async sendWithRetries(key: string, file: File, signal: AbortSignal): Promise<Upload> {
    for (let attempt = 0; ; attempt++) {
      try {
        const onProgress = (progress: number) => this.patch(key, { progress });
        return await this.deps.send({ key, file, signal, onProgress });
      } catch (error) {
        const delay = RETRY_DELAYS_MS[attempt];
        const transient = error instanceof ApiClientError && TRANSIENT.has(error.code);
        if (signal.aborted || !transient || delay === undefined) throw error;
        await pause(delay, signal);
        signal.throwIfAborted();
        // If this fails too, the next attempt reports why.
        await this.deps.refreshSession().catch(() => undefined);
        signal.throwIfAborted();
        this.patch(key, { progress: 0 });
      }
    }
  }

  private remove(key: string) {
    this.files.delete(key);
    this.update(this.items.filter((item) => item.key !== key));
  }

  private patch(key: string, change: Partial<QueueItem>) {
    this.update(this.items.map((item) => (item.key === key ? { ...item, ...change } : item)));
  }

  private update(items: readonly QueueItem[]) {
    this.items = items;
    for (const listener of this.listeners) listener();
  }
}
