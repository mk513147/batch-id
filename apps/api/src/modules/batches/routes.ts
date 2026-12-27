import { chooseSizeInputSchema, createBatchInputSchema } from '@batch-id/contracts';
import { Router } from 'express';
import { z } from 'zod';
import { AppError } from '../../http/errors.ts';
import { rateLimited, type RateLimiter } from '../../http/rate-limit.ts';
import type { SendBody } from '../../http/send-body.ts';
import { parseInput } from '../../http/validate.ts';
import type { Identity } from '../auth/access-token.ts';
import type { Authenticated, RequireSession } from '../auth/session.ts';
import { setSize } from '../photos/queries.ts';
import { requireOk } from '../photos/routes.ts';
import type { prepareDownload } from './download.ts';
import { createBatch, deleteBatch, getBatch, listBatches } from './queries.ts';

interface BatchRouteDependencies {
  authenticated: Authenticated;
  requireCurrentSession: RequireSession;
  limiter: RateLimiter;
  sendBody: SendBody;
  /** Deletes what it can at once. Cleanup does the rest. */
  deleteFiles: (batchId: string) => Promise<void>;
  prepareDownload: (user: Identity, batchId: string) => ReturnType<typeof prepareDownload>;
}

const batchParams = z.object({ batchId: z.uuid() });
const historyQuery = z.object({ before: z.uuid().optional() });

const batchNotFound = () => new AppError(404, 'NOT_FOUND', 'This batch does not exist.');

export function batchRoutes(deps: BatchRouteDependencies): Router {
  const { authenticated, requireCurrentSession, limiter, sendBody } = deps;
  const router = Router();

  const enforceLimit = async (userId: string) => {
    if (!(await limiter.limit({ key: `user:${userId}` })).success) throw rateLimited();
  };

  router.post(
    '/',
    authenticated(async ({ req, db, userId }) => {
      const { requestKey } = parseInput(createBatchInputSchema, req.body);
      await enforceLimit(userId);
      return getBatch(db, userId, await createBatch(db, userId, requestKey));
    }),
  );

  router.get(
    '/',
    authenticated(({ req, db, userId }) => listBatches(db, userId, parseInput(historyQuery, req.query).before)),
  );

  router.get(
    '/:batchId',
    authenticated(async ({ req, db, userId }) => {
      const { batchId } = parseInput(batchParams, req.params);
      const batch = await getBatch(db, userId, batchId);
      if (!batch) throw batchNotFound();
      return batch;
    }),
  );

  router.delete(
    '/:batchId',
    authenticated(async ({ req, db, userId }) => {
      const { batchId } = parseInput(batchParams, req.params);
      if (!(await deleteBatch(db, userId, batchId))) throw batchNotFound();
      await deps.deleteFiles(batchId);
      return getBatch(db, userId, batchId);
    }),
  );

  // Like the photos' own files, this does not renew the session.
  router.get('/:batchId/download', async (req, res) => {
    const user = await requireCurrentSession(req, res);
    await enforceLimit(user.userId);
    const { batchId } = parseInput(batchParams, req.params);
    const { size, write } = await deps.prepareDownload(user, batchId);
    res.attachment('photos.zip').type('zip');
    await sendBody(res, size, write);
  });

  router.put(
    '/:batchId/size',
    authenticated(async ({ req, db, userId }) => {
      const { batchId } = parseInput(batchParams, req.params);
      const { presetId } = parseInput(chooseSizeInputSchema, req.body);
      await enforceLimit(userId);
      requireOk(await setSize(db, userId, batchId, presetId));
      return getBatch(db, userId, batchId);
    }),
  );

  return router;
}
