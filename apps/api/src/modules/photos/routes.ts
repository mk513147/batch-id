import {
  applyCrop,
  fingerprintSchema,
  fitCrop,
  saveCropInputSchema,
  saveHeadersSchema,
  skipPhotoInputSchema,
  type CropEdit,
} from '@batch-id/contracts';
import { Router, type Request } from 'express';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Database, UseDatabase } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import { rateLimited, type RateLimiter } from '../../http/rate-limit.ts';
import type { SendBody } from '../../http/send-body.ts';
import { parseInput } from '../../http/validate.ts';
import type { ObjectStorage } from '../../storage/object-storage.ts';
import type { Authenticated, RequireSession } from '../auth/session.ts';
import { outputName } from '../batches/file-name.ts';
import type { UploadBody } from '../batches/routes.ts';
import { getBatch } from '../batches/queries.ts';
import {
  getAspect,
  getPhoto,
  getPhotoFile,
  listFaces,
  realignPhoto,
  removeOutput,
  resetCrop,
  saveCrops,
  skipPhoto,
  type EditOutcome,
  type PhotoRef,
} from './queries.ts';
import { createPhotoSaver } from './save-photo.ts';

interface PhotoRouteDependencies {
  authenticated: Authenticated;
  requireCurrentSession: RequireSession;
  useDatabase: UseDatabase;
  storage: ObjectStorage;
  limiter: RateLimiter;
  uploadBody: UploadBody;
  sendBody: SendBody;
  logger: Logger;
}

const photoParams = z.object({ batchId: z.uuid(), photoId: z.uuid() });
const saveParams = z.object({ batchId: z.uuid(), fingerprint: fingerprintSchema });
const fileParams = photoParams.extend({ kind: z.enum(['preview', 'output']) });

const EDIT_ERRORS: Record<Exclude<EditOutcome, 'ok'>, [number, 'NOT_FOUND' | 'BATCH_CLOSED' | 'BATCH_NOT_READY' | 'BAD_REQUEST' | 'PLAN_NOT_AVAILABLE', string]> = {
  not_found: [404, 'NOT_FOUND', 'This photo or batch does not exist.'],
  batch_closed: [409, 'BATCH_CLOSED', 'This batch has expired or has not been processed yet.'],
  busy: [409, 'BATCH_NOT_READY', 'This is still being processed, or cannot be changed. Try again in a moment.'],
  unknown_preset: [400, 'BAD_REQUEST', 'This photo size does not exist.'],
  format_not_allowed: [403, 'PLAN_NOT_AVAILABLE', 'Your plan does not include this file format.'],
  empty: [409, 'BATCH_NOT_READY', 'There are no photos to make.'],
};

/** Throws the error a client should see, unless the change was made. */
export function requireOk(outcome: EditOutcome): void {
  if (outcome === 'ok') return;
  const [status, code, message] = EDIT_ERRORS[outcome];
  throw new AppError(status, code, message);
}

async function requirePhoto(db: Database, ref: PhotoRef) {
  const photo = await getPhoto(db, ref);
  if (!photo) throw new AppError(404, 'NOT_FOUND', 'This photo does not exist.');
  return photo;
}

/** Checks a crop from the browser and keeps it inside the photo. */
async function readCrop(db: Database, ref: PhotoRef, crop: CropEdit) {
  const { size } = await requirePhoto(db, ref);
  const aspect = await getAspect(db, ref.userId, ref.batchId);
  if (!size || !aspect) throw new AppError(409, 'BATCH_NOT_READY', 'This photo has not been processed yet.');
  return fitCrop(size, aspect, crop);
}

/** Mounted below a batch, whose ID is in the path. */
export function photoRoutes(deps: PhotoRouteDependencies): Router {
  const { authenticated, requireCurrentSession, useDatabase, storage, limiter, uploadBody, sendBody } = deps;
  const savePhoto = createPhotoSaver(deps);
  const router = Router({ mergeParams: true });
  const refOf = (req: Request, userId: string): PhotoRef => ({ userId, ...parseInput(photoParams, req.params) });

  // Saves a photo that the browser has finished. Like uploads, this does not renew the session.
  router.put('/:fingerprint', async (req, res) => {
    const { userId } = await requireCurrentSession(req, res);
    if (!(await limiter.limit({ key: `user:${userId}` })).success) throw rateLimited();
    const params = parseInput(saveParams, req.params);
    const headers = parseInput(saveHeadersSchema, req.headers);
    const body = uploadBody(req);
    if (!body) throw new AppError(400, 'BAD_REQUEST', 'The request has no file.');
    const file = { body, bytes: headers['content-length'], sha256: headers['x-content-sha256'] };
    res.json({ data: await savePhoto({ userId, ...params }, headers['x-photo-details'], file) });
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

  router.put(
    '/:photoId/crop',
    authenticated(async ({ req, db, userId }) => {
      const ref = refOf(req, userId);
      const crop = await readCrop(db, ref, parseInput(saveCropInputSchema, req.body).crop);
      requireOk(await saveCrops(db, userId, ref.batchId, [{ id: ref.photoId, crop }], { reviewed: true }));
      return getPhoto(db, ref);
    }),
  );

  router.delete(
    '/:photoId/crop',
    authenticated(async ({ req, db, userId }) => {
      const ref = refOf(req, userId);
      await requirePhoto(db, ref);
      requireOk(await resetCrop(db, ref));
      return getPhoto(db, ref);
    }),
  );

  router.post(
    '/:photoId/align',
    authenticated(async ({ req, db, userId }) => {
      const ref = refOf(req, userId);
      const area = await readCrop(db, ref, parseInput(saveCropInputSchema, req.body).crop);
      requireOk(await realignPhoto(db, ref, area));
      return getPhoto(db, ref);
    }),
  );

  router.put(
    '/:photoId/skipped',
    authenticated(async ({ req, db, userId }) => {
      const ref = refOf(req, userId);
      const { skipped } = parseInput(skipPhotoInputSchema, req.body);
      await requirePhoto(db, ref);
      requireOk(await skipPhoto(db, ref, skipped));
      return getPhoto(db, ref);
    }),
  );

  router.post(
    '/:photoId/apply-to-all',
    authenticated(async ({ req, db, userId }) => {
      const ref = refOf(req, userId);
      await requirePhoto(db, ref);
      const faces = await listFaces(db, userId, ref.batchId);
      const source = faces.find((face) => face.id === ref.photoId);
      if (!source) throw new AppError(409, 'BATCH_NOT_READY', 'No face was found in this photo, so its crop cannot be copied.');
      const others = faces.filter((face) => face !== source);
      if (others.length > 0) {
        const crops = others.map((face) => ({ id: face.id, crop: applyCrop(source, face) }));
        requireOk(await saveCrops(db, userId, ref.batchId, crops, { reviewed: false }));
      }
      return getBatch(db, userId, ref.batchId);
    }),
  );

  // Like uploads, these do not renew the session: a page asks for many images at once.
  router.get('/:photoId/:kind', async (req, res) => {
    const { userId } = await requireCurrentSession(req, res);
    const { kind, ...ids } = parseInput(fileParams, req.params);
    const file = await useDatabase((db) => getPhotoFile(db, { userId, ...ids }, kind));
    const object = file && (await storage.get(file.storageKey));
    if (!file || !object) throw new AppError(404, 'NOT_FOUND', 'This file does not exist.');
    if (kind === 'output') res.attachment(outputName(file.photoName, file.format));
    res.type(file.format);
    await sendBody(res, object.size, (out) => object.body.pipeTo(out));
  });

  return router;
}
