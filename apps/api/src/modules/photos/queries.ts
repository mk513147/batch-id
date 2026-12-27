import type { Background, Crop, Photo, Size } from '@batch-id/contracts';
import type { Database } from '../../db/client.ts';

/** Identifies one photo. Always includes the owner. */
export interface PhotoRef {
  userId: string;
  batchId: string;
  photoId: string;
}

/** Expects images as i and the batch's preset as p. */
export const PHOTO_JSON = `jsonb_build_object(
  'id', i.id, 'fingerprint', encode(i.content_sha256, 'hex'), 'name', i.original_name, 'status', i.status,
  'flags', array_remove(i.quality_flags, 'low_resolution') || CASE
    WHEN round((i.crop ->> 'height')::numeric) < p.height_px THEN ARRAY['low_resolution'] ELSE '{}' END,
  'size', CASE WHEN i.crop IS NOT NULL THEN jsonb_build_object('width', i.width_px, 'height', i.height_px) END,
  'crop', i.crop,
  'background', i.background,
  'output', (
    SELECT jsonb_build_object('format', o.format, 'bytes', o.byte_size) FROM app.stored_objects o
    WHERE o.image_id = i.id AND o.delete_after IS NULL))`;

export async function getPhoto(db: Database, { userId, batchId, photoId }: PhotoRef): Promise<Photo | undefined> {
  const { rows } = await db.query<{ photo: Photo }>(
    `SELECT ${PHOTO_JSON} AS photo FROM app.images i
     JOIN app.upload_batches b ON b.id = i.batch_id
     LEFT JOIN app.crop_presets p ON p.id = b.crop_preset_id
     WHERE i.user_id = $1 AND i.batch_id = $2 AND i.id = $3`,
    [userId, batchId, photoId],
  );
  return rows[0]?.photo;
}

export type EditOutcome = 'ok' | 'not_found' | 'batch_closed' | 'unknown_preset';

async function outcomeOf(db: Database, call: string, values: unknown[]): Promise<EditOutcome> {
  const { rows } = await db.query<{ outcome: EditOutcome }>(`SELECT app.${call} AS outcome`, values);
  return rows[0]!.outcome;
}

const rounded = (crop: Crop): Crop => ({
  centreX: Math.round(crop.centreX * 100) / 100,
  centreY: Math.round(crop.centreY * 100) / 100,
  width: Math.round(crop.width * 100) / 100,
  height: Math.round(crop.height * 100) / 100,
  angle: Math.round(crop.angle * 100) / 100,
});

/** Finished photos of another size are removed. */
export const setSize = (db: Database, userId: string, batchId: string, presetId: string) =>
  outcomeOf(db, 'set_size($1, $2, $3)', [userId, batchId, presetId]);

export const removeOutput = (db: Database, ref: PhotoRef) =>
  outcomeOf(db, 'remove_output($1, $2, $3)', [ref.userId, ref.batchId, ref.photoId]);

/** Identifies a photo being saved. Always includes the owner. */
export interface SaveRef {
  userId: string;
  batchId: string;
  fingerprint: string;
}

export type SaveProblem =
  | 'not_found'
  | 'batch_closed'
  | 'size_changed'
  | 'format_not_allowed'
  | 'too_large'
  | 'batch_too_large'
  | 'batch_limit'
  | 'period_limit'
  | 'background_limit'
  | 'background_not_allowed'
  | 'timed_out';

type BeginSaveResult = { outcome: 'ok'; object_id: string; width: number; height: number } | { outcome: SaveProblem };

export async function beginSave(
  db: Database,
  { userId, batchId, fingerprint }: SaveRef,
  file: { presetId: string; format: string; bytes: number; crc32: number; storageKey: string; background: Background | null },
  deviceId: string | undefined,
): Promise<BeginSaveResult> {
  const { rows } = await db.query<BeginSaveResult>('SELECT * FROM app.begin_photo($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [
    userId,
    batchId,
    Buffer.from(fingerprint, 'hex'),
    file.presetId,
    file.format,
    file.bytes,
    file.crc32,
    file.storageKey,
    deviceId,
    file.background && JSON.stringify(file.background),
  ]);
  return rows[0]!;
}

export async function finishSave(
  db: Database,
  { batchId, fingerprint }: SaveRef,
  objectId: string,
  photo: { presetId: string; name: string; size: Size; crop: Crop; flags: readonly string[]; background: Background | null },
): Promise<{ outcome: 'ok'; image_id: string } | { outcome: SaveProblem }> {
  const { rows } = await db.query<{ outcome: 'ok'; image_id: string } | { outcome: SaveProblem }>(
    'SELECT * FROM app.finish_photo($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
    [
      batchId,
      Buffer.from(fingerprint, 'hex'),
      objectId,
      photo.presetId,
      photo.name,
      photo.size.width,
      photo.size.height,
      JSON.stringify(rounded(photo.crop)),
      photo.flags,
      photo.background && JSON.stringify(photo.background),
    ],
  );
  return rows[0]!;
}

/** Returns the quota of a failed save and schedules its file for deletion. */
export async function cancelSave(db: Database, { batchId, fingerprint }: SaveRef, objectId: string): Promise<void> {
  await db.query('SELECT app.cancel_save($1, $2, $3)', [batchId, Buffer.from(fingerprint, 'hex'), objectId]);
}

export interface PhotoFile {
  storageKey: string;
  format: string;
  photoName: string;
}

/** Undefined once the batch has expired, even if its files have not been deleted yet. */
export async function getPhotoFile(db: Database, { userId, batchId, photoId }: PhotoRef): Promise<PhotoFile | undefined> {
  const { rows } = await db.query<PhotoFile>(
    `SELECT o.storage_key AS "storageKey", o.format, i.original_name AS "photoName"
     FROM app.stored_objects o
     JOIN app.images i ON i.id = o.image_id
     JOIN app.upload_batches b ON b.id = i.batch_id
     WHERE i.user_id = $1 AND i.batch_id = $2 AND i.id = $3 AND o.delete_after IS NULL
       AND o.deleted_at IS NULL AND b.status = 'open' AND b.expires_at > now()`,
    [userId, batchId, photoId],
  );
  return rows[0];
}
