import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { UPLOAD_CONTENT_TYPE } from '@batch-id/contracts';
import { httpServerHandler, type ExecutionContext } from 'cloudflare:node';
import { env as bindings } from 'cloudflare:workers';
import { loadEnv } from './config/env.ts';
import { createLogger } from './config/logger.ts';
import { createDatabase, type UseDatabase } from './db/client.ts';
import { createApp } from './http/app.ts';
import { cleanUp } from './modules/batches/cleanup.ts';
import { createR2Storage } from './storage/r2-storage.ts';

const env = loadEnv(bindings);
// Workers has no stdout file to write to; console output is what Cloudflare collects.
// eslint-disable-next-line no-console
const logger = createLogger(env.LOG_LEVEL, { write: (line) => console.log(line.trimEnd()) });

/**
 * Files not accepted within an hour are deleted (`begin_upload`, `begin_save`). An upload must end before that, or it
 * could be stored after its deletion and stay behind.
 */
const LONGEST_UPLOAD_MS = 50 * 60 * 1000;

/** The upload's body, which breaks off when it takes too long. Null if its size is not given. */
function limitTime(request: Request): ReadableStream | null {
  const size = Number(request.headers.get('content-length'));
  if (!request.body || !(size > 0)) return null;
  const { readable, writable } = new FixedLengthStream(size);
  // A failure also ends `readable`, which makes storing the file fail.
  request.body.pipeTo(writable, { signal: AbortSignal.timeout(LONGEST_UPLOAD_MS) }).catch(() => undefined);
  return readable;
}

/** Bodies of the current request that bypass Express. */
interface Exchange {
  upload: ReadableStream | null;
  reply?: ReadableStream;
}
const exchanges = new AsyncLocalStorage<Exchange>();

const useDatabase: UseDatabase = (work) => createDatabase(bindings.HYPERDRIVE.connectionString)(work);
const storage = createR2Storage(bindings.PHOTOS);

const app = createApp({
  env,
  logger,
  useDatabase,
  authLimiter: bindings.AUTH_LIMITER,
  uploadLimiter: bindings.UPLOAD_LIMITER,
  storage,
  uploadBody: () => exchanges.getStore()?.upload ?? undefined,
  async sendBody(res, size, write) {
    if (res.req.method === 'HEAD') return void res.end();
    const exchange = exchanges.getStore();
    if (!exchange) throw new Error('no current request');
    // Also makes a body of the wrong size fail, and sets Content-Length.
    const { readable, writable } = new FixedLengthStream(size);
    exchange.reply = readable;
    // Sends the headers. The body replaces the empty one below.
    res.end();
    await write(writable);
  },
});

const server = createServer(app);
server.listen(8080);
const handler = httpServerHandler(server);

export default {
  /**
   * Files bypass Express and stream straight between storage and the browser. Copying every chunk through
   * JavaScript would exceed the CPU time that Workers allows for one request.
   */
  async fetch(request: Request, env: unknown, context: ExecutionContext): Promise<Response> {
    const isUpload = request.headers.get('content-type') === UPLOAD_CONTENT_TYPE;
    const headersOnly = { method: request.method, headers: request.headers };
    const exchange: Exchange = { upload: isUpload ? limitTime(request) : null };
    const forExpress = isUpload ? new Request(request.url, headersOnly) : request;
    const answer = exchanges.run(exchange, () => handler.fetch(forExpress, env, context));
    // Lets a fully received file be recorded even if the browser is closed at that moment.
    if (isUpload) context.waitUntil(answer);
    const response = await answer;
    if (!exchange.reply) return response;
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    return new Response(exchange.reply, { status: response.status, headers });
  },

  /** Runs every minute, as set in wrangler.jsonc. */
  async scheduled(): Promise<void> {
    try {
      await cleanUp(useDatabase, storage, logger);
    } catch (error) {
      // Also makes the run show up as failed at Cloudflare. The next one continues where this one stopped.
      logger.error({ err: error }, 'cleanup failed');
      throw error;
    }
  },
};
