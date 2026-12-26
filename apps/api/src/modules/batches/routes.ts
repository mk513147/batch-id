import {
  chooseSizeInputSchema,
  createBatchInputSchema,
  exportInputSchema,
  MAX_ARCHIVE_BYTES,
  uploadHeadersSchema,
  type Upload,
} from '@batch-id/contracts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { AppError } from '../../http/errors.ts';
import { rateLimited, type RateLimiter } from '../../http/rate-limit.ts';
import type { SendBody } from '../../http/send-body.ts';
import { parseInput } from '../../http/validate.ts';
import type { Authenticated, RequireSession } from '../auth/session.ts';
import { changeSize, exportBatch } from '../photos/queries.ts';
import { requireOk } from '../photos/routes.ts';
import type { prepareDownload } from './download.ts';
import { displayName } from './file-name.ts';
import {
  cancelUpload,
  createBatch,
  deleteBatch,
  getBatch,
  getUpload,
  listBatches,
  submitBatch,
  type SubmitOutcome,
  type UploadRef,
} from './queries.ts';
import { batchNotFound, type IncomingFile } from './receive-upload.ts';

/** Returns the raw body of an upload request, or undefined if it has none. */
export type UploadBody = (req: Request) => ReadableStream | undefined;

interface BatchRouteDependencies {
  authenticated: Authenticated;
  requireCurrentSession: RequireSession;
  limiter: RateLimiter;
  uploadBody: UploadBody;
  sendBody: SendBody;
  /** Deletes what it can at once. Cleanup does the rest. */
  deleteFiles: (batchId: string) => Promise<void>;
  prepareDownload: (userId: string, batchId: string) => ReturnType<typeof prepareDownload>;
  receiveUpload: (ref: UploadRef, file: IncomingFile) => Promise<Upload>;
}

const SUBMIT_ERRORS: Record<Exclude<SubmitOutcome, 'ok' | 'not_found'>, () => AppError> = {
  unknown_preset: () => new AppError(400, 'BAD_REQUEST', 'This photo size does not exist.'),
  batch_closed: () => new AppError(409, 'BATCH_CLOSED', 'This batch has already been processed or has expired.'),
  still_extracting: () => new AppError(409, 'BATCH_NOT_READY', 'A ZIP file is still being opened. Try again in a moment.'),
  empty: () => new AppError(409, 'BATCH_NOT_READY', 'Add at least one photo first.'),
};

const batchParams = z.object({ batchId: z.uuid() });
const historyQuery = z.object({ before: z.uuid().optional() });
const uploadParams = batchParams.extend({ uploadKey: z.uuid() });

export function batchRoutes(deps: BatchRouteDependencies): Router {
  const { authenticated, requireCurrentSession, limiter, uploadBody, sendBody, receiveUpload } = deps;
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
    const { userId } = await requireCurrentSession(req, res);
    await enforceLimit(userId);
    const { batchId } = parseInput(batchParams, req.params);
    const { size, write } = await deps.prepareDownload(userId, batchId);
    res.attachment('photos.zip').type('zip');
    await sendBody(res, size, write);
  });

  router.post(
    '/:batchId/process',
    authenticated(async ({ req, db, userId }) => {
      const { batchId } = parseInput(batchParams, req.params);
      const { presetId } = parseInput(chooseSizeInputSchema, req.body);
      await enforceLimit(userId);
      const outcome = await submitBatch(db, userId, batchId, presetId);
      if (outcome === 'not_found') throw batchNotFound();
      if (outcome !== 'ok') throw SUBMIT_ERRORS[outcome]();
      return getBatch(db, userId, batchId);
    }),
  );

  router.put(
    '/:batchId/size',
    authenticated(async ({ req, db, userId }) => {
      const { batchId } = parseInput(batchParams, req.params);
      const { presetId } = parseInput(chooseSizeInputSchema, req.body);
      await enforceLimit(userId);
      requireOk(await changeSize(db, userId, batchId, presetId));
      return getBatch(db, userId, batchId);
    }),
  );

  router.post(
    '/:batchId/export',
    authenticated(async ({ req, db, userId }) => {
      const { batchId } = parseInput(batchParams, req.params);
      const input = parseInput(exportInputSchema, req.body);
      await enforceLimit(userId);
      requireOk(await exportBatch(db, userId, batchId, input));
      return getBatch(db, userId, batchId);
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
