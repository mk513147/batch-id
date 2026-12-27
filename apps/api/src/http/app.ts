import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Env } from '../config/env.ts';
import type { UseDatabase } from '../db/client.ts';
import { accountRoutes, planRoutes } from '../modules/account/routes.ts';
import { adminRoutes } from '../modules/admin/routes.ts';
import { createTokenVerifier } from '../modules/auth/access-token.ts';
import { createAuthCookies } from '../modules/auth/cookies.ts';
import { authRoutes } from '../modules/auth/routes.ts';
import { createAuthenticated, createCurrentSessionReader, createSessionReader } from '../modules/auth/session.ts';
import { createSupabaseAuth } from '../modules/auth/supabase-auth.ts';
import { deleteBatchFiles } from '../modules/batches/cleanup.ts';
import { prepareDownload } from '../modules/batches/download.ts';
import { batchRoutes } from '../modules/batches/routes.ts';
import { healthRoutes } from '../modules/health/routes.ts';
import { photoRoutes, type UploadBody } from '../modules/photos/routes.ts';
import { presetRoutes } from '../modules/presets/routes.ts';
import type { ObjectStorage } from '../storage/object-storage.ts';
import { errorHandler, notFound, requestContext, requireTrustedOrigin } from './middleware.ts';
import type { RateLimiter } from './rate-limit.ts';
import type { SendBody } from './send-body.ts';

export interface AppDependencies {
  env: Omit<Env, 'LOG_LEVEL'>;
  logger: Logger;
  useDatabase: UseDatabase;
  /** Limits sign-in and other account requests. */
  authLimiter: RateLimiter;
  /** Limits uploads and new batches for each user. */
  uploadLimiter: RateLimiter;
  storage: ObjectStorage;
  uploadBody: UploadBody;
  sendBody: SendBody;
}

/** Builds the app without opening ports or connections, so tests can supply their own dependencies. */
export function createApp(deps: AppDependencies): Express {
  const { env, logger, useDatabase, authLimiter, uploadLimiter, storage, uploadBody, sendBody } = deps;
  const auth = createSupabaseAuth(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY);
  const cookies = createAuthCookies(env.APP_ENV === 'production');
  const verify = createTokenVerifier(env.SUPABASE_URL);
  const requireSession = createSessionReader({ auth, cookies, verify });
  const requireCurrentSession = createCurrentSessionReader({ cookies, verify });
  const authenticated = createAuthenticated(requireSession, cookies, useDatabase);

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
  const options = {
    emailEnabled: env.EMAIL_ENABLED === 'on',
    contactUrl: env.CONTACT_URL || null,
    operatorName: env.OPERATOR_NAME || null,
  };
  app.use(
    '/api/auth',
    authRoutes({ auth, cookies, requireSession, limiter: authLimiter, logger, webOrigin: env.WEB_ORIGIN, options }),
  );
  app.use('/api/plans', planRoutes(useDatabase));
  app.use('/api/account', accountRoutes(authenticated));
  app.use('/api/admin', adminRoutes(authenticated, auth, logger));
  app.use('/api/presets', presetRoutes(authenticated));
  app.use('/api/batches/:batchId/photos', photoRoutes({ authenticated, requireCurrentSession, cookies, useDatabase, storage, limiter: uploadLimiter, uploadBody, sendBody, logger }));
  app.use(
    '/api/batches',
    batchRoutes({
      authenticated,
      requireCurrentSession,
      limiter: uploadLimiter,
      sendBody,
      deleteFiles: (batchId) => deleteBatchFiles(useDatabase, storage, logger, batchId),
      prepareDownload: (userId, batchId) => prepareDownload(useDatabase, storage, userId, batchId),
    }),
  );

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
