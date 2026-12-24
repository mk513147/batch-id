import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Env } from '../config/env.ts';
import type { UseDatabase } from '../db/client.ts';
import { accountRoutes, planRoutes } from '../modules/account/routes.ts';
import { createTokenVerifier } from '../modules/auth/access-token.ts';
import { createAuthCookies } from '../modules/auth/cookies.ts';
import { authRoutes, type RateLimiter } from '../modules/auth/routes.ts';
import { createAuthenticated, createSessionReader } from '../modules/auth/session.ts';
import { createSupabaseAuth } from '../modules/auth/supabase-auth.ts';
import { healthRoutes } from '../modules/health/routes.ts';
import { errorHandler, notFound, requestContext, requireTrustedOrigin } from './middleware.ts';

export interface AppDependencies {
  env: Omit<Env, 'LOG_LEVEL'>;
  logger: Logger;
  useDatabase: UseDatabase;
  /** Limits sign-in and other account requests. */
  authLimiter: RateLimiter;
}

/** Builds the app without opening ports or connections, so tests can supply their own dependencies. */
export function createApp({ env, logger, useDatabase, authLimiter }: AppDependencies): Express {
  const auth = createSupabaseAuth(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY);
  const cookies = createAuthCookies(env.APP_ENV === 'production');
  const requireSession = createSessionReader({ auth, cookies, verify: createTokenVerifier(env.SUPABASE_URL) });
  const authenticated = createAuthenticated(requireSession, useDatabase);

  const app = express();
  app.use(requestContext(logger));
  app.use(helmet());
  app.use('/api', (_req, res, next) => {
    // API responses are private by default.
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(requireTrustedOrigin(env.WEB_ORIGIN));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRoutes(useDatabase));
  app.use('/api/auth', authRoutes({ auth, cookies, requireSession, limiter: authLimiter, logger, webOrigin: env.WEB_ORIGIN }));
  app.use('/api/plans', planRoutes(useDatabase));
  app.use('/api/account', accountRoutes(authenticated));

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
