import { createBatchInputSchema, MAX_ARCHIVE_BYTES, uploadHeadersSchema, type Upload } from '@batch-id/contracts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { AppError } from '../../http/errors.ts';
import { rateLimited, type RateLimiter } from '../../http/rate-limit.ts';
import { parseInput } from '../../http/validate.ts';
import type { Authenticated, RequireSession } from '../auth/session.ts';
import { displayName } from './file-name.ts';
import { cancelUpload, createBatch, getBatch, getUpload, type UploadRef } from './queries.ts';
import { batchNotFound, type IncomingFile } from './receive-upload.ts';

/** Returns the raw body of an upload request, or undefined if it has none. */
export type UploadBody = (req: Request) => ReadableStream | undefined;

interface BatchRouteDependencies {
  authenticated: Authenticated;
  requireCurrentSession: RequireSession;
  limiter: RateLimiter;
  uploadBody: UploadBody;
  receiveUpload: (ref: UploadRef, file: IncomingFile) => Promise<Upload>;
}

const batchParams = z.object({ batchId: z.uuid() });
const uploadParams = batchParams.extend({ uploadKey: z.uuid() });

export function batchRoutes(deps: BatchRouteDependencies): Router {
  const { authenticated, requireCurrentSession, limiter, uploadBody, receiveUpload } = deps;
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
    '/:batchId',
    authenticated(async ({ req, db, userId }) => {
      const { batchId } = parseInput(batchParams, req.params);
      const batch = await getBatch(db, userId, batchId);
      if (!batch) throw batchNotFound();
      return batch;
    }),
  );

  router.put('/:batchId/uploads/:uploadKey', async (req, res) => {
    const { userId } = await requireCurrentSession(req, res);
    await enforceLimit(userId);
    const params = parseInput(uploadParams, req.params);
    const headers = parseInput(uploadHeadersSchema, req.headers);
    const kind = headers['x-upload-kind'];
    const bytes = headers['content-length'];
    if (kind === 'archive' && bytes > MAX_ARCHIVE_BYTES) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'This ZIP file is too large.');
    }
    const body = uploadBody(req);
    if (!body) throw new AppError(400, 'BAD_REQUEST', 'The request has no file.');

    const file = { kind, name: displayName(headers['x-file-name']), bytes, sha256: headers['x-content-sha256'], body };
    const data = await receiveUpload({ userId, ...params }, file);
    res.json({ data });
  });

  router.delete(
    '/:batchId/uploads/:uploadKey',
    authenticated(async ({ req, db, userId }) => {
      const ref = { userId, ...parseInput(uploadParams, req.params) };
      await cancelUpload(db, ref);
      const upload = await getUpload(db, ref);
      if (!upload) throw new AppError(404, 'NOT_FOUND', 'This upload does not exist.');
      return upload;
    }),
  );

  return router;
}
