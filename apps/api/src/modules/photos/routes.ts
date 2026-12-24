import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { fitCrop, saveCropInputSchema, skipPhotoInputSchema, type CropEdit } from '@batch-id/contracts';
import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Database, UseDatabase } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import { parseInput } from '../../http/validate.ts';
import type { ObjectStorage } from '../../storage/object-storage.ts';
import type { Authenticated, RequireSession } from '../auth/session.ts';
import { getBatch } from '../batches/queries.ts';
import { applyCrop } from './apply-crop.ts';
import {
  getAspect,
  getPhoto,
  getPhotoFile,
  listFaces,
  realignPhoto,
  resetCrop,
  saveCrops,
  skipPhoto,
  type EditOutcome,
  type PhotoRef,
} from './queries.ts';

interface PhotoRouteDependencies {
  authenticated: Authenticated;
  requireCurrentSession: RequireSession;
  useDatabase: UseDatabase;
  storage: ObjectStorage;
}

const photoParams = z.object({ batchId: z.uuid(), photoId: z.uuid() });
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
export function photoRoutes({ authenticated, requireCurrentSession, useDatabase, storage }: PhotoRouteDependencies): Router {
  const router = Router({ mergeParams: true });
  const refOf = (req: Request, userId: string): PhotoRef => ({ userId, ...parseInput(photoParams, req.params) });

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
    res.type(file.format).setHeader('Content-Length', object.size);
    if (kind === 'output') {
      const name = file.photoName.replace(/\.[^.]*$/, '');
      res.attachment(`${name}.${file.format === 'jpeg' ? 'jpg' : file.format}`);
    }
    await pipeline(Readable.fromWeb(object.body as NodeReadableStream), res);
  });

  return router;
}
