import type { Batch, BatchHistory, BatchSummary } from '@batch-id/contracts';
import type { Database } from '../../db/client.ts';
import { PHOTO_JSON } from '../photos/queries.ts';
import { PRESET_JSON } from '../presets/queries.ts';

/** An expired batch is closed at once, even before cleanup deletes it. */
const IS_OPEN = "(b.status = 'open' AND b.expires_at > now())";
const BATCH_FIELDS = `'id', b.id, 'createdAt', b.created_at, 'expiresAt', b.expires_at, 'deletedAt', b.deleted_at,
  'status', CASE WHEN b.status = 'deleted' OR ${IS_OPEN} THEN b.status ELSE 'deleting' END`;
const HISTORY_PAGE = 20;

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
       'photoCount', coalesce(b.photo_count, i.total),
       'finished', (SELECT count(*) FROM app.stored_objects o
                    WHERE o.batch_id = b.id AND o.delete_after IS NULL)) AS batch
     FROM app.upload_batches b
     LEFT JOIN app.crop_presets p ON p.id = b.crop_preset_id
     CROSS JOIN LATERAL (SELECT count(*) AS total FROM app.images WHERE batch_id = b.id) i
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
     JOIN app.stored_objects o ON o.image_id = i.id AND o.delete_after IS NULL
     WHERE b.id = $2 AND b.user_id = $1 AND ${IS_OPEN} ORDER BY i.created_at, i.id`,
    [userId, batchId],
  );
  return rows;
}

