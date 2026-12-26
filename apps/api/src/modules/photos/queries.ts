import type { Crop, ExportInput, FaceInPhoto, Photo, Size } from '@batch-id/contracts';
import type { Database } from '../../db/client.ts';

/** Identifies one photo. Always includes the owner. */
export interface PhotoRef {
  userId: string;
  batchId: string;
  photoId: string;
}

/**
 * Expects images as i and the batch's preset as p. `low_resolution` describes the current crop, not the
 * one the image worker proposed. Face positions stay on the server.
 */
export const PHOTO_JSON = `jsonb_build_object(
  'id', i.id, 'fingerprint', encode(i.content_sha256, 'hex'), 'name', i.original_name, 'status', i.status,
  'flags', array_remove(i.quality_flags, 'low_resolution') || CASE
    WHEN round((i.crop ->> 'height')::numeric) < p.height_px THEN ARRAY['low_resolution'] ELSE '{}' END,
  'size', CASE WHEN i.crop IS NOT NULL THEN jsonb_build_object('width', i.width_px, 'height', i.height_px) END,
  'crop', i.crop,
  'edited', i.crop IS DISTINCT FROM i.auto_crop,
  'hasFace', coalesce((i.detection ->> 'faces')::integer, 0) > 0,
  'hasPreview', EXISTS (
    SELECT 1 FROM app.stored_objects o WHERE o.image_id = i.id AND o.kind = 'preview' AND o.delete_after IS NULL),
  'output', coalesce(
    (SELECT jsonb_build_object('status', 'ready', 'format', o.format, 'bytes', o.byte_size) FROM app.stored_objects o
     WHERE o.image_id = i.id AND o.kind = 'output' AND o.delete_after IS NULL),
    (SELECT jsonb_build_object('format', j.payload ->> 'format', 'bytes', NULL,
       'status', CASE WHEN j.status = 'failed' THEN 'failed' ELSE 'rendering' END) FROM app.processing_jobs j
     WHERE j.image_id = i.id AND j.kind = 'render' AND j.status <> 'succeeded')))`;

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

/** Shape of the final photos of a batch: width divided by height. */
export async function getAspect(db: Database, userId: string, batchId: string): Promise<number | undefined> {
  const { rows } = await db.query<{ aspect: number }>(
    `SELECT p.width_px::float8 / p.height_px AS aspect
     FROM app.upload_batches b JOIN app.crop_presets p ON p.id = b.crop_preset_id WHERE b.user_id = $1 AND b.id = $2`,
    [userId, batchId],
  );
  return rows[0]?.aspect;
}

/** Everything `applyCrop` needs, for the photos of a batch in which a face was found. */
export async function listFaces(
  db: Database,
  userId: string,
  batchId: string,
): Promise<(FaceInPhoto & { id: string; crop: Crop })[]> {
  const { rows } = await db.query<FaceInPhoto & { id: string; crop: Crop }>(
    `SELECT id, crop, auto_crop AS "autoCrop", jsonb_build_object('width', width_px, 'height', height_px) AS size,
       detection -> 'leftEye' AS "leftEye", detection -> 'rightEye' AS "rightEye", detection -> 'chin' AS chin
     FROM app.images
     WHERE user_id = $1 AND batch_id = $2 AND status IN ('ready', 'needs_review') AND (detection ->> 'faces')::integer > 0`,
    [userId, batchId],
  );
  return rows;
}

export type EditOutcome =
  | 'ok'
  | 'not_found'
  | 'batch_closed'
  | 'busy'
  | 'unknown_preset'
  | 'format_not_allowed'
  | 'empty';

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

/** `reviewed` also marks the photos as checked by a person. */
export async function saveCrops(
  db: Database,
  userId: string,
  batchId: string,
  crops: { id: string; crop: Crop }[],
  { reviewed }: { reviewed: boolean },
): Promise<EditOutcome> {
  const { rows } = await db.query<{ outcome: EditOutcome; saved: number }>(
    'SELECT * FROM app.save_crops($1, $2, $3, $4)',
    [userId, batchId, JSON.stringify(crops.map(({ id, crop }) => ({ id, crop: rounded(crop) }))), reviewed],
  );
  const { outcome, saved } = rows[0]!;
  return outcome === 'ok' && saved === 0 ? 'busy' : outcome;
}

export const resetCrop = (db: Database, ref: PhotoRef) =>
  outcomeOf(db, 'reset_crop($1, $2, $3)', [ref.userId, ref.batchId, ref.photoId]);

export const skipPhoto = (db: Database, ref: PhotoRef, skipped: boolean) =>
  outcomeOf(db, 'skip_photo($1, $2, $3, $4)', [ref.userId, ref.batchId, ref.photoId, skipped]);

export const realignPhoto = (db: Database, ref: PhotoRef, area: Crop) =>
  outcomeOf(db, 'realign_photo($1, $2, $3, $4)', [ref.userId, ref.batchId, ref.photoId, JSON.stringify(area)]);

/** Batches processed by the image worker have the status `submitted`. */
export async function changeSize(db: Database, userId: string, batchId: string, presetId: string): Promise<EditOutcome> {
  const { rowCount } = await db.query("SELECT 1 FROM app.upload_batches WHERE user_id = $1 AND id = $2 AND status = 'submitted'", [
    userId,
    batchId,
  ]);
  return outcomeOf(db, rowCount ? 'change_size($1, $2, $3)' : 'set_size($1, $2, $3)', [userId, batchId, presetId]);
}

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
  | 'timed_out';

type BeginSaveResult = { outcome: 'ok'; object_id: string; width: number; height: number } | { outcome: SaveProblem };

export async function beginSave(
  db: Database,
  { userId, batchId, fingerprint }: SaveRef,
  file: { presetId: string; format: string; bytes: number; crc32: number; storageKey: string },
): Promise<BeginSaveResult> {
  const { rows } = await db.query<BeginSaveResult>('SELECT * FROM app.begin_save($1, $2, $3, $4, $5, $6, $7, $8)', [
    userId,
    batchId,
    Buffer.from(fingerprint, 'hex'),
    file.presetId,
    file.format,
    file.bytes,
    file.crc32,
    file.storageKey,
  ]);
  return rows[0]!;
}

export async function finishSave(
  db: Database,
  { batchId, fingerprint }: SaveRef,
  objectId: string,
  photo: { presetId: string; name: string; size: Size; crop: Crop; flags: readonly string[] },
): Promise<{ outcome: 'ok'; image_id: string } | { outcome: SaveProblem }> {
  const { rows } = await db.query<{ outcome: 'ok'; image_id: string } | { outcome: SaveProblem }>(
    'SELECT * FROM app.finish_save($1, $2, $3, $4, $5, $6, $7, $8, $9)',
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
    ],
  );
  return rows[0]!;
}

/** Returns the quota of a failed save and schedules its file for deletion. */
export async function cancelSave(db: Database, { batchId, fingerprint }: SaveRef, objectId: string): Promise<void> {
  await db.query('SELECT app.cancel_save($1, $2, $3)', [batchId, Buffer.from(fingerprint, 'hex'), objectId]);
}

export const exportBatch = (db: Database, userId: string, batchId: string, { format, enlarge }: ExportInput) =>
  outcomeOf(db, 'export_batch($1, $2, $3, $4)', [userId, batchId, format, enlarge]);

export interface PhotoFile {
  storageKey: string;
  format: string;
  photoName: string;
}

/** Undefined once the batch has expired, even if its files have not been deleted yet. */
export async function getPhotoFile(
  db: Database,
  { userId, batchId, photoId }: PhotoRef,
  kind: 'preview' | 'output',
): Promise<PhotoFile | undefined> {
  const { rows } = await db.query<PhotoFile>(
    `SELECT o.storage_key AS "storageKey", o.format, i.original_name AS "photoName"
     FROM app.stored_objects o
     JOIN app.images i ON i.id = o.image_id
     JOIN app.upload_batches b ON b.id = i.batch_id
     WHERE i.user_id = $1 AND i.batch_id = $2 AND i.id = $3 AND o.kind = $4 AND o.delete_after IS NULL
       AND o.deleted_at IS NULL AND b.status IN ('open', 'submitted') AND b.expires_at > now()`,
    [userId, batchId, photoId, kind],
  );
  return rows[0];
}
