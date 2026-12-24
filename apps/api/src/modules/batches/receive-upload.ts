import { randomUUID } from 'node:crypto';
import type { Rejection, Upload, UploadKind } from '@batch-id/contracts';
import type { Logger } from 'pino';
import type { UseDatabase } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import { ChecksumMismatchError, type ObjectStorage } from '../../storage/object-storage.ts';
import { detectFormat, SIGNATURE_BYTES } from './file-type.ts';
import { beginUpload, finishUpload, getUpload, markObjectDeleted, rejectUpload, type UploadRef } from './queries.ts';

interface UploadDependencies {
  useDatabase: UseDatabase;
  storage: ObjectStorage;
  logger: Logger;
}

export interface IncomingFile {
  kind: UploadKind;
  name: string;
  bytes: number;
  sha256: string | undefined;
  body: ReadableStream;
}

export const batchNotFound = () => new AppError(404, 'NOT_FOUND', 'This batch does not exist.');

/**
 * Checks the limits, stores the file, then accepts or rejects it by its content. The database is not
 * held open while the file arrives, which can take minutes on a slow connection.
 */
export function createUploadReceiver({ useDatabase, storage, logger }: UploadDependencies) {
  async function discard(storageKey: string, objectId: string) {
    try {
      await storage.delete(storageKey);
      await useDatabase((db) => markObjectDeleted(db, objectId));
    } catch (error) {
      // Cleanup in the image worker retries it.
      logger.warn({ err: error }, 'rejected upload not deleted yet');
    }
  }

  async function storeAndIdentify(storageKey: string, file: IncomingFile): Promise<{ format: string } | { rejection: Rejection }> {
    try {
      await storage.put(storageKey, file.body, { sha256: file.sha256 });
    } catch (error) {
      if (error instanceof ChecksumMismatchError) return { rejection: 'checksum_mismatch' };
      throw error;
    }
    const format = detectFormat(await storage.readStart(storageKey, SIGNATURE_BYTES));
    if (!format || (format === 'zip') !== (file.kind === 'archive')) {
      return { rejection: file.kind === 'archive' ? 'invalid_archive' : 'unsupported_type' };
    }
    return { format };
  }

  return async function receiveUpload(ref: UploadRef, file: IncomingFile): Promise<Upload> {
    const storageKey = `${file.kind}/${randomUUID()}`;
    const { outcome, object_id: objectId } = await useDatabase((db) => beginUpload(db, ref, { ...file, storageKey }));
    if (outcome === 'not_found') throw batchNotFound();
    if (outcome === 'batch_closed') throw new AppError(409, 'BATCH_CLOSED', 'This batch no longer accepts files.');

    if (outcome === 'ok') {
      let kept: boolean;
      try {
        const result = await storeAndIdentify(storageKey, file);
        kept = await useDatabase(async (db) => {
          if ('format' in result) return finishUpload(db, ref, objectId, result.format);
          await rejectUpload(db, ref, objectId, result.rejection);
          return false;
        });
      } catch (error) {
        // The upload can be retried with the same key. The file is left to scheduled cleanup, not deleted
        // here: if only the database's reply was lost, the photo has been accepted.
        throw new AppError(503, 'SERVICE_UNAVAILABLE', 'The file could not be stored. Please try again.', { cause: error });
      }
      if (!kept) await discard(storageKey, objectId);
    }

    const upload = await useDatabase((db) => getUpload(db, ref));
    if (!upload) throw new Error('upload disappeared');
    return upload;
  };
}
