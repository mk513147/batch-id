import { MAX_DOWNLOAD_BYTES } from '@batch-id/contracts';
import type { UseDatabase } from '../../db/client.ts';
import { AppError } from '../../http/errors.ts';
import type { ObjectStorage } from '../../storage/object-storage.ts';
import type { Identity } from '../auth/access-token.ts';
import { requireActiveUser } from '../auth/active.ts';
import { outputName, uniqueNames } from './file-name.ts';
import { listFinalPhotos } from './queries.ts';
import { planZip, writeZip } from './zip.ts';

/** All final photos of a batch as one ZIP file. */
export async function prepareDownload(useDatabase: UseDatabase, storage: ObjectStorage, user: Identity, batchId: string) {
  const photos = await useDatabase(async (db) => {
    await requireActiveUser(db, user.userId, user.email);
    return listFinalPhotos(db, user.userId, batchId);
  });
  if (photos.length === 0) throw new AppError(404, 'NOT_FOUND', 'There are no final photos to download.');
  const names = uniqueNames(photos.map((photo) => outputName(photo.photoName, photo.format)));
  const plan = planZip(
    photos.map(({ bytes, crc32 }, index) => ({ name: names[index]!, bytes, crc32 })),
    new Date(),
  );
  if (plan.size > MAX_DOWNLOAD_BYTES) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'These photos are too large for one ZIP file. Download them one by one.');
  }
  return {
    size: plan.size,
    write: (out: WritableStream<Uint8Array>) =>
      writeZip(out, plan, async (index) => {
        const object = await storage.get(photos[index]!.storageKey);
        if (!object) throw new Error('stored file is missing');
        return object.body;
      }),
  };
}
