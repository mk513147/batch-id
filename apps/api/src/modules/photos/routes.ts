import { fingerprintSchema, saveHeadersSchema } from '@batch-id/contracts';
import { Router, type Request } from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { UseDatabase } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import { rateLimited, type RateLimiter } from '../../http/rate-limit.ts';
import type { SendBody } from '../../http/send-body.ts';
import { parseInput } from '../../http/validate.ts';
import type { ObjectStorage } from '../../storage/object-storage.ts';
import { requireActiveUser } from '../auth/active.ts';
import type { AuthCookies } from '../auth/cookies.ts';
import type { Authenticated, RequireSession } from '../auth/session.ts';
import { outputName } from '../batches/file-name.ts';
import { getPhoto, getPhotoFile, removeOutput, type EditOutcome, type PhotoRef } from './queries.ts';
import { createPhotoSaver } from './save-photo.ts';

/** Returns the raw body of an upload request, or undefined if it has none. */
export type UploadBody = (req: Request) => ReadableStream | undefined;

interface PhotoRouteDependencies {
  authenticated: Authenticated;
  requireCurrentSession: RequireSession;
  cookies: AuthCookies;
  useDatabase: UseDatabase;
  storage: ObjectStorage;
  limiter: RateLimiter;
  uploadBody: UploadBody;
  sendBody: SendBody;
  logger: Logger;
}

const photoParams = z.object({ batchId: z.uuid(), photoId: z.uuid() });
const saveParams = z.object({ batchId: z.uuid(), fingerprint: fingerprintSchema });

const EDIT_ERRORS: Record<Exclude<EditOutcome, 'ok'>, () => AppError> = {
  not_found: () => new AppError(404, 'NOT_FOUND', 'This photo or batch does not exist.'),
  batch_closed: () => new AppError(409, 'BATCH_CLOSED', 'This batch has expired or was deleted.'),
  unknown_preset: () => new AppError(400, 'BAD_REQUEST', 'This photo size does not exist.'),
};

/** Throws the error a client should see, unless the change was made. */
export function requireOk(outcome: EditOutcome): void {
  if (outcome !== 'ok') throw EDIT_ERRORS[outcome]();
}

/** Mounted below a batch, whose ID is in the path. */
export function photoRoutes(deps: PhotoRouteDependencies): Router {
  const { authenticated, requireCurrentSession, cookies, useDatabase, storage, limiter, uploadBody, sendBody } = deps;
  const savePhoto = createPhotoSaver(deps);
  const router = Router({ mergeParams: true });
  const refOf = (req: Request, userId: string): PhotoRef => ({ userId, ...parseInput(photoParams, req.params) });

  // Saves a photo that the browser has finished. This does not renew the session.
  router.put('/:fingerprint', async (req, res) => {
    const { userId, email } = await requireCurrentSession(req, res);
    if (!(await limiter.limit({ key: `user:${userId}` })).success) throw rateLimited();
    const params = parseInput(saveParams, req.params);
    const headers = parseInput(saveHeadersSchema, req.headers);
    const body = uploadBody(req);
    if (!body) throw new AppError(400, 'BAD_REQUEST', 'The request has no file.');
    const file = { body, bytes: headers['content-length'], sha256: headers['x-content-sha256'] };
    const details = headers['x-photo-details'];
    res.json({ data: await savePhoto({ userId, ...params }, details, file, { email, deviceId: cookies.deviceId(req) }) });
  });

  // Takes a finished photo out of the batch. Saving it again is free.
  router.delete(
    '/:photoId/output',
    authenticated(async ({ req, db, userId }) => {
      const ref = refOf(req, userId);
      requireOk(await removeOutput(db, ref));
      return getPhoto(db, ref);
    }),
  );

  // Does not renew the session either: a page asks for many images at once.
  router.get('/:photoId/output', async (req, res) => {
    const { userId, email } = await requireCurrentSession(req, res);
    const file = await useDatabase(async (db) => {
      await requireActiveUser(db, userId, email);
      return getPhotoFile(db, refOf(req, userId));
    });
    const object = file && (await storage.get(file.storageKey));
    if (!file || !object) throw new AppError(404, 'NOT_FOUND', 'This file does not exist.');
    res.attachment(outputName(file.photoName, file.format)).type(file.format);
    await sendBody(res, object.size, (out) => object.body.pipeTo(out));
  });

  return router;
}
