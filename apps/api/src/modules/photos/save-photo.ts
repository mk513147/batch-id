import { randomUUID } from 'node:crypto';
import { cleanName, fitCrop, readPhotoStart, type FinishedPhoto, type Photo } from '@batch-id/contracts';
import type { Logger } from 'pino';
import type { UseDatabase } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import { ChecksumMismatchError, type ObjectStorage } from '../../storage/object-storage.ts';
import { requireActiveUser } from '../auth/active.ts';
import { beginSave, cancelSave, finishSave, getPhoto, type SaveProblem, type SaveRef } from './queries.ts';

/** Browsers write far smaller headers. */
const HEADER_BYTES = 16_384;

interface SaveDependencies {
  useDatabase: UseDatabase;
  storage: ObjectStorage;
  logger: Logger;
}

export interface FinishedFile {
  body: ReadableStream;
  bytes: number;
  sha256: string;
}

const PROBLEMS: Record<SaveProblem, () => AppError> = {
  not_found: () => new AppError(404, 'NOT_FOUND', 'This batch does not exist.'),
  batch_closed: () => new AppError(409, 'BATCH_CLOSED', 'This batch no longer accepts photos.'),
  size_changed: () => new AppError(409, 'BATCH_NOT_READY', 'The photo size of this batch was changed elsewhere. Save again.'),
  format_not_allowed: () => new AppError(403, 'PLAN_NOT_AVAILABLE', 'Your plan does not include this file format.'),
  too_large: () => new AppError(413, 'PAYLOAD_TOO_LARGE', 'This file is too large for a photo of this size.'),
  batch_too_large: () => new AppError(413, 'PAYLOAD_TOO_LARGE', 'This batch has reached the storage limit of your plan.'),
  batch_limit: () => new AppError(409, 'BATCH_LIMIT', 'Your plan does not allow more photos in one batch.'),
  period_limit: () => new AppError(409, 'MONTH_LIMIT', 'You have no photos left this month.'),
  background_limit: () => new AppError(409, 'BACKGROUND_LIMIT', 'You have no background removals left this month.'),
  background_not_allowed: () => new AppError(403, 'PLAN_NOT_AVAILABLE', 'Your plan does not include this background.'),
  timed_out: () => unavailable(),
};
const unavailable = (cause?: unknown) =>
  new AppError(503, 'SERVICE_UNAVAILABLE', 'The photo could not be saved. Please try again.', { cause });
const invalid = () => new AppError(400, 'INVALID_PHOTO', 'This is not a finished photo of the chosen size.');

/**
 * Checks the limits, stores a photo finished by the browser, then accepts it only if its content is a photo of
 * exactly the batch's size. The database is not held open while the file arrives.
 */
export function createPhotoSaver({ useDatabase, storage, logger }: SaveDependencies) {
  async function check(storageKey: string, file: FinishedFile, wanted: { format: string; width: number; height: number }) {
    try {
      await storage.put(storageKey, file.body, { sha256: file.sha256 });
    } catch (error) {
      if (error instanceof ChecksumMismatchError) throw unavailable(error);
      throw error;
    }
    const found = readPhotoStart(await storage.readStart(storageKey, HEADER_BYTES));
    if (found?.format !== wanted.format || found.width !== wanted.width || found.height !== wanted.height) throw invalid();
  }

  /** Returns what a failed save was holding. If this fails as well, scheduled cleanup does it. */
  async function release(ref: SaveRef, objectId: string) {
    try {
      await useDatabase((db) => cancelSave(db, ref, objectId));
    } catch (error) {
      logger.warn({ err: error }, 'failed save not released yet');
    }
  }

  return async function savePhoto(
    ref: SaveRef,
    photo: FinishedPhoto,
    file: FinishedFile,
    { email, deviceId }: { email: string; deviceId: string | undefined },
  ): Promise<Photo> {
    const storageKey = `output/${randomUUID()}`;
    const begun = await useDatabase(async (db) => {
      await requireActiveUser(db, ref.userId, email);
      return beginSave(db, ref, { ...photo, bytes: file.bytes, storageKey }, deviceId);
    });
    if (begun.outcome !== 'ok') throw PROBLEMS[begun.outcome]();
    const { object_id: objectId, width, height } = begun;
    try {
      await check(storageKey, file, { format: photo.format, width, height });
    } catch (error) {
      await release(ref, objectId);
      throw error instanceof AppError ? error : unavailable(error);
    }

    const crop = fitCrop(photo.size, width / height, photo.crop);
    const flags = [...new Set(photo.flags)];
    let saved: Awaited<ReturnType<typeof finishSave>>;
    try {
      saved = await useDatabase((db) => finishSave(db, ref, objectId, { ...photo, name: cleanName(photo.name), crop, flags }));
    } catch (error) {
      // Nothing is released: if only the database's reply was lost, the photo has been accepted.
      throw unavailable(error);
    }
    if (saved.outcome !== 'ok') {
      await release(ref, objectId);
      throw PROBLEMS[saved.outcome]();
    }
    const { image_id: photoId } = saved;
    const result = await useDatabase((db) => getPhoto(db, { ...ref, photoId }));
    if (!result) throw PROBLEMS.batch_closed();
    return result;
  };
}
