import type { Batch, BatchHistory, BatchSummary, Rejection, Upload, UploadKind } from '@batch-id/contracts';
import type { Database } from '../../db/client.ts';
import { PHOTO_JSON } from '../photos/queries.ts';
import { PRESET_JSON } from '../presets/queries.ts';

/** An expired batch is closed at once, even before cleanup deletes it. */
const IS_OPEN = "(b.status IN ('open', 'submitted') AND b.expires_at > now())";
const BATCH_FIELDS = `'id', b.id, 'createdAt', b.created_at, 'expiresAt', b.expires_at, 'deletedAt', b.deleted_at,
  'status', CASE WHEN b.status = 'deleted' OR ${IS_OPEN} THEN b.status ELSE 'deleting' END`;
const HISTORY_PAGE = 20;

const UPLOAD_JSON = `jsonb_build_object(
  'key', u.upload_key, 'kind', u.kind, 'name', u.original_name, 'status', u.status, 'rejection', u.rejection,
  'acceptedCount', u.accepted_count, 'rejectedFiles', u.rejected_files)`;

/** Creates a batch, or returns the one already created with this key. Its expiry never changes. */
export async function createBatch(db: Database, userId: string, requestKey: string): Promise<string> {
  await db.query(
    `INSERT INTO app.upload_batches (user_id, request_key, expires_at)
     SELECT $1, $2, now() + make_interval(days => p.retention_days)
     FROM app.subscriptions s JOIN app.plans p ON p.id = s.plan_id
     WHERE s.user_id = $1 AND s.ended_at IS NULL
     ON CONFLICT (user_id, request_key) DO NOTHING`,
    [userId, requestKey],
  );
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM app.upload_batches WHERE user_id = $1 AND request_key = $2',
    [userId, requestKey],
  );
  if (!rows[0]) throw new Error('account has no active subscription');
  return rows[0].id;
}

export async function getBatch(db: Database, userId: string, batchId: string): Promise<Batch | undefined> {
  const { rows } = await db.query<{ batch: Batch }>(
    `SELECT jsonb_build_object(
       ${BATCH_FIELDS},
       'uploads', coalesce((
         SELECT jsonb_agg(${UPLOAD_JSON} ORDER BY u.created_at, u.upload_key) FROM app.uploads u
         WHERE u.batch_id = b.id AND ${IS_OPEN} AND u.rejection IS DISTINCT FROM 'cancelled'), '[]'),
       'photos', coalesce((
         SELECT jsonb_agg(${PHOTO_JSON} ORDER BY i.created_at, i.id)
         FROM app.images i WHERE i.batch_id = b.id AND ${IS_OPEN}), '[]'),
       'preset', CASE WHEN p.id IS NOT NULL THEN ${PRESET_JSON} END) AS batch
     FROM app.upload_batches b LEFT JOIN app.crop_presets p ON p.id = b.crop_preset_id
     WHERE b.id = $2 AND b.user_id = $1`,
    [userId, batchId],
  );
  return rows[0]?.batch;
}

/** A page of the user's batches, starting after `before`. Batches that never got a photo are left out. */
export async function listBatches(db: Database, userId: string, before: string | undefined): Promise<BatchHistory> {
  const { rows } = await db.query<{ batch: BatchSummary }>(
    `SELECT jsonb_build_object(
       ${BATCH_FIELDS}, 'presetName', p.name,
       'photoCount', coalesce(b.photo_count, i.total), 'processing', i.processing, 'needsReview', i.needs_review,
       'finished', (SELECT count(*) FROM app.stored_objects o
                    WHERE o.batch_id = b.id AND o.kind = 'output' AND o.delete_after IS NULL)) AS batch
     FROM app.upload_batches b
     LEFT JOIN app.crop_presets p ON p.id = b.crop_preset_id
     CROSS JOIN LATERAL (
       SELECT count(*) AS total, count(*) FILTER (WHERE status = 'processing') AS processing,
         count(*) FILTER (WHERE status = 'needs_review') AS needs_review
       FROM app.images WHERE batch_id = b.id) i
     WHERE b.user_id = $1 AND coalesce(b.photo_count, i.total) > 0
       AND ($2::uuid IS NULL OR (b.created_at, b.id) < (
         SELECT created_at, id FROM app.upload_batches WHERE id = $2 AND user_id = $1))
     ORDER BY b.created_at DESC, b.id DESC LIMIT ${HISTORY_PAGE + 1}`,
    [userId, before],
  );
  const batches = rows.slice(0, HISTORY_PAGE).map((row) => row.batch);
  return { batches, next: rows.length > HISTORY_PAGE ? batches.at(-1)!.id : null };
}

/** Closes a batch and makes all its files due for deletion. False if the user has no such batch. */
export async function deleteBatch(db: Database, userId: string, batchId: string): Promise<boolean> {
  const { rowCount } = await db.query('SELECT app.close_batch(id) FROM app.upload_batches WHERE id = $2 AND user_id = $1', [userId, batchId]);
  return rowCount === 1;
}

export interface FinalPhoto {
  storageKey: string;
  format: string;
  photoName: string;
  bytes: number;
  crc32: number;
}

/** The final photos of an open batch, in the order shown to the user. */
export async function listFinalPhotos(db: Database, userId: string, batchId: string): Promise<FinalPhoto[]> {
  const { rows } = await db.query<FinalPhoto>(
    `SELECT o.storage_key AS "storageKey", o.format, i.original_name AS "photoName",
       o.byte_size::float8 AS bytes, o.crc32::float8 AS crc32
     FROM app.upload_batches b
     JOIN app.images i ON i.batch_id = b.id
     JOIN app.stored_objects o ON o.image_id = i.id AND o.kind = 'output' AND o.delete_after IS NULL
     WHERE b.id = $2 AND b.user_id = $1 AND ${IS_OPEN} ORDER BY i.created_at, i.id`,
    [userId, batchId],
  );
  return rows;
}

export type SubmitOutcome = 'ok' | 'not_found' | 'unknown_preset' | 'batch_closed' | 'still_extracting' | 'empty';

/** Closes the batch to uploads and queues its photos for the image worker. */
export async function submitBatch(db: Database, userId: string, batchId: string, presetId: string): Promise<SubmitOutcome> {
  const { rows } = await db.query<{ outcome: SubmitOutcome }>('SELECT app.submit_batch($1, $2, $3) AS outcome', [
    userId,
    batchId,
    presetId,
  ]);
  return rows[0]!.outcome;
}

/** Identifies one upload. Always includes the owner. */
export interface UploadRef {
  userId: string;
  batchId: string;
  uploadKey: string;
}

export async function getUpload(db: Database, ref: UploadRef): Promise<Upload | undefined> {
  const { rows } = await db.query<{ upload: Upload }>(
    `SELECT ${UPLOAD_JSON} AS upload FROM app.uploads u WHERE user_id = $1 AND batch_id = $2 AND upload_key = $3`,
    [ref.userId, ref.batchId, ref.uploadKey],
  );
  return rows[0]?.upload;
}

interface NewUpload {
  kind: UploadKind;
  name: string;
  bytes: number;
  sha256: string | undefined;
  storageKey: string;
}

type BeginResult =
  | { outcome: 'ok'; object_id: string }
  | { outcome: 'not_found' | 'batch_closed' | 'done'; object_id: null };

export async function beginUpload(db: Database, ref: UploadRef, file: NewUpload): Promise<BeginResult> {
  const { rows } = await db.query<BeginResult>('SELECT * FROM app.begin_upload($1, $2, $3, $4, $5, $6, $7, $8)', [
    ref.userId,
    ref.batchId,
    ref.uploadKey,
    file.kind,
    file.name,
    file.bytes,
    file.sha256 ? Buffer.from(file.sha256, 'hex') : null,
    file.storageKey,
  ]);
  return rows[0]!;
}

/** True if the file is now in use. Otherwise the caller must delete it. */
export async function finishUpload(db: Database, ref: UploadRef, objectId: string, format: string): Promise<boolean> {
  const { rows } = await db.query<{ kept: boolean }>('SELECT app.finish_upload($1, $2, $3, $4) AS kept', [
    ref.batchId,
    ref.uploadKey,
    objectId,
    format,
  ]);
  return rows[0]!.kept;
}

export async function rejectUpload(db: Database, ref: UploadRef, objectId: string, reason: Rejection): Promise<void> {
  await db.query('SELECT app.reject_upload($1, $2, $3, $4)', [ref.batchId, ref.uploadKey, objectId, reason]);
}

/** Stops an upload still in progress and returns its quota. Does nothing once it has finished. */
export async function cancelUpload(db: Database, ref: UploadRef): Promise<void> {
  await db.query(
    `SELECT app.reject_upload(batch_id, upload_key, object_id, 'cancelled') FROM app.uploads
     WHERE user_id = $1 AND batch_id = $2 AND upload_key = $3 AND status = 'uploading'`,
    [ref.userId, ref.batchId, ref.uploadKey],
  );
}

export async function markObjectDeleted(db: Database, objectId: string): Promise<void> {
  await db.query('UPDATE app.stored_objects SET deleted_at = now() WHERE id = $1', [objectId]);
}
