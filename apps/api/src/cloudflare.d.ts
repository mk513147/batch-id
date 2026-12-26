// The parts of the Workers runtime this API uses.

/** Passes bytes through without JavaScript, and fails unless exactly this many arrive. */
declare class FixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(size: number);
}

declare module 'cloudflare:workers' {
  export const env: Record<string, unknown> & {
    HYPERDRIVE: { connectionString: string };
    AUTH_LIMITER: import('./http/rate-limit.ts').RateLimiter;
    UPLOAD_LIMITER: import('./http/rate-limit.ts').RateLimiter;
    PHOTOS: import('./storage/r2-storage.ts').R2Bucket;
  };
}

declare module 'cloudflare:node' {
  import type { Server } from 'node:http';
  export function httpServerHandler(server: Server): {
    fetch: (request: Request, env: unknown, context: ExecutionContext) => Promise<Response>;
  };
  export interface ExecutionContext {
    /** Keeps the Worker running until this has ended. */
    waitUntil(work: Promise<unknown>): void;
  }
}
