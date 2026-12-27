import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { UPLOAD_CONTENT_TYPE } from '@batch-id/contracts';
import type { Env } from '../../src/config/env.ts';
import { createLogger } from '../../src/config/logger.ts';
import type { UseDatabase } from '../../src/db/client.ts';
import { createApp } from '../../src/http/app.ts';
import type { RateLimiter } from '../../src/http/rate-limit.ts';
import type { ObjectStorage } from '../../src/storage/object-storage.ts';
import { createMemoryStorage } from './memory-storage.ts';

export const WEB_ORIGIN = 'http://localhost:5173';
const SECRET_KEY = 'sb_secret_test';

interface TestAppOptions {
  env?: Partial<Env>;
  useDatabase?: UseDatabase;
  authLimiter?: RateLimiter;
  uploadLimiter?: RateLimiter;
  storage?: ObjectStorage;
}

const unlimited: RateLimiter = { limit: async () => ({ success: true }) };
const noDatabase: UseDatabase = () => Promise.reject(new Error('this test has no database'));

/** The real app with captured logs. By default the database is unavailable and nothing is limited. */
export function createTestApp(options: TestAppOptions = {}) {
  const lines: string[] = [];
  const app = createApp({
    env: {
      APP_ENV: 'development',
      WEB_ORIGIN,
      SUPABASE_URL: 'http://127.0.0.1:1',
      SUPABASE_SECRET_KEY: SECRET_KEY,
      EMAIL_ENABLED: 'on',
      CONTACT_URL: '',
      OPERATOR_NAME: '',
      ...options.env,
    },
    logger: createLogger('info', { write: (line: string) => void lines.push(line) }),
    useDatabase: options.useDatabase ?? noDatabase,
    authLimiter: options.authLimiter ?? unlimited,
    uploadLimiter: options.uploadLimiter ?? unlimited,
    storage: options.storage ?? createMemoryStorage().storage,
    uploadBody: (req) =>
      req.get('content-type') === UPLOAD_CONTENT_TYPE ? (Readable.toWeb(req) as unknown as ReadableStream) : undefined,
    async sendBody(res, size, write) {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      res.setHeader('Content-Length', size);
      await Promise.all([write(writable), pipeline(Readable.fromWeb(readable as NodeReadableStream), res)]);
    },
  });
  return { app, logs: () => lines.join('') };
}
