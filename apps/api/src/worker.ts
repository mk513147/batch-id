import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { UPLOAD_CONTENT_TYPE } from '@batch-id/contracts';
import { httpServerHandler, type ExecutionContext } from 'cloudflare:node';
import { env as bindings } from 'cloudflare:workers';
import { loadEnv } from './config/env.ts';
import { createLogger } from './config/logger.ts';
import { createDatabase } from './db/client.ts';
import { createApp } from './http/app.ts';
import { createR2Storage } from './storage/r2-storage.ts';

const env = loadEnv(bindings);
// Workers has no stdout file to write to; console output is what Cloudflare collects.
// eslint-disable-next-line no-console
const logger = createLogger(env.LOG_LEVEL, { write: (line) => console.log(line.trimEnd()) });

/** The original body of the current upload request. */
const uploadBodies = new AsyncLocalStorage<ReadableStream | null>();

const app = createApp({
  env,
  logger,
  useDatabase: (work) => createDatabase(bindings.HYPERDRIVE.connectionString)(work),
  authLimiter: bindings.AUTH_LIMITER,
  uploadLimiter: bindings.UPLOAD_LIMITER,
  storage: createR2Storage(bindings.PHOTOS),
  uploadBody: () => uploadBodies.getStore() ?? undefined,
});

const server = createServer(app);
server.listen(8080);
const handler = httpServerHandler(server);

export default {
  /**
   * Upload bodies bypass Express and stream straight into storage. Copying every chunk through
   * JavaScript would exceed the CPU time that Workers allows for one request.
   */
  fetch(request: Request, env: unknown, context: ExecutionContext): Promise<Response> {
    if (request.headers.get('content-type') !== UPLOAD_CONTENT_TYPE) return handler.fetch(request, env, context);
    const withoutBody = new Request(request.url, { method: request.method, headers: request.headers });
    const response = uploadBodies.run(request.body, () => handler.fetch(withoutBody, env, context));
    // Lets a fully received file be recorded even if the browser is closed at that moment.
    context.waitUntil(response);
    return response;
  },
};
