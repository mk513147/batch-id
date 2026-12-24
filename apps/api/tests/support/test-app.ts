import type { Env } from '../../src/config/env.ts';
import { createLogger } from '../../src/config/logger.ts';
import type { UseDatabase } from '../../src/db/client.ts';
import { createApp } from '../../src/http/app.ts';
import type { RateLimiter } from '../../src/modules/auth/routes.ts';

export const WEB_ORIGIN = 'http://localhost:5173';
const SECRET_KEY = 'sb_secret_test';

interface TestAppOptions {
  env?: Partial<Env>;
  useDatabase?: UseDatabase;
  authLimiter?: RateLimiter;
}

const noDatabase: UseDatabase = () => Promise.reject(new Error('this test has no database'));

/** The real app with captured logs. By default the database is unavailable and nothing is limited. */
export function createTestApp({ env, useDatabase = noDatabase, authLimiter }: TestAppOptions = {}) {
  const lines: string[] = [];
  const app = createApp({
    env: {
      APP_ENV: 'development',
      WEB_ORIGIN,
      SUPABASE_URL: 'http://127.0.0.1:1',
      SUPABASE_SECRET_KEY: SECRET_KEY,
      ...env,
    },
    logger: createLogger('info', { write: (line: string) => void lines.push(line) }),
    useDatabase,
    authLimiter: authLimiter ?? { limit: async () => ({ success: true }) },
  });
  return { app, logs: () => lines.join('') };
}
