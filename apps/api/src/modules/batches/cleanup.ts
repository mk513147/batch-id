import type { Logger } from 'pino';
import type { Database, UseDatabase } from '../../db/client.ts';
import type { ObjectStorage } from '../../storage/object-storage.ts';

/** Limits for one run, which must fit in the time that Workers allows. The next run continues. */
const MAX_BATCHES = 50;
const MAX_FILES = 500;
const MAX_USERS = 50;

/**
 * Closes expired batches, deletes files whose time is up, releases what abandoned uploads were holding and ends
 * plans whose paid time has passed.
 * Runs every minute. Several runs at the same time do not disturb each other.
 */
export async function cleanUp(useDatabase: UseDatabase, storage: ObjectStorage, logger: Logger): Promise<void> {
  await useDatabase(async (db) => {
    // One statement for each user and batch below: locking several users at once could block another run.
    const held = await db.query<{ user_id: string }>(
      `SELECT DISTINCT user_id FROM app.quota_reservations WHERE status = 'open' AND expires_at <= now() LIMIT ${MAX_BATCHES}`,
    );
    for (const { user_id } of held.rows) await db.query('SELECT app.release_expired_quota($1)', [user_id]);
    const expired = await db.query<{ id: string }>(
      `SELECT id FROM app.upload_batches WHERE status = 'open' AND expires_at <= now()
       ORDER BY expires_at LIMIT ${MAX_BATCHES}`,
    );
    for (const { id } of expired.rows) await db.query('SELECT app.close_batch($1)', [id]);

    const unpaid = await db.query<{ id: string }>(`SELECT id FROM app.users_past_paid_time() id LIMIT ${MAX_USERS}`);
    for (const { id } of unpaid.rows) {
      const { rows } = await db.query<{ ended: boolean }>('SELECT app.end_paid_plan($1) AS ended', [id]);
      if (rows[0]!.ended) logger.info({ userId: id }, 'paid plan ended');
    }

    await deleteDueFiles(db, storage, logger);
    await finishDeletedBatches(db, logger);
    const { rows } = await db.query<{ count: number }>('SELECT app.finish_deleted_users() AS count');
    if (rows[0]!.count > 0) logger.info({ users: rows[0]!.count }, 'users deleted');
  });
}

/** Deletes the files of a batch that has just been closed. A failure is left to the next cleanup. */
export async function deleteBatchFiles(useDatabase: UseDatabase, storage: ObjectStorage, logger: Logger, batchId: string): Promise<void> {
  try {
    await useDatabase(async (db) => {
      await deleteDueFiles(db, storage, logger, batchId);
      await finishDeletedBatches(db, logger);
    });
  } catch (error) {
    logger.warn({ err: error }, 'batch not deleted yet');
  }
}

async function deleteDueFiles(db: Database, storage: ObjectStorage, logger: Logger, batchId?: string): Promise<void> {
  await db.query('BEGIN');
  try {
    // Locked, so a photo cannot be accepted while its file is being deleted.
    const { rows } = await db.query<{ id: string; storage_key: string }>(
      `SELECT id, storage_key FROM app.stored_objects
       WHERE deleted_at IS NULL AND delete_after <= now() AND ($1::uuid IS NULL OR batch_id = $1)
       ORDER BY delete_after LIMIT ${MAX_FILES} FOR UPDATE SKIP LOCKED`,
      [batchId],
    );
    if (rows.length > 0) {
      const ids = rows.map((row) => row.id);
      try {
        await storage.delete(rows.map((row) => row.storage_key));
        await db.query('UPDATE app.stored_objects SET deleted_at = now() WHERE id = ANY ($1)', [ids]);
        logger.info({ files: ids.length }, 'files deleted');
      } catch (error) {
        logger.warn({ err: error, files: ids.length }, 'files not deleted, will retry');
        await db.query(
          `UPDATE app.stored_objects SET delete_attempts = delete_attempts + 1,
             delete_after = now() + least(interval '1 minute' * power(2, least(delete_attempts, 10)), interval '6 hours')
           WHERE id = ANY ($1)`,
          [ids],
        );
      }
    }
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

async function finishDeletedBatches(db: Database, logger: Logger): Promise<void> {
  const { rows } = await db.query<{ count: number }>('SELECT app.finish_deleted_batches() AS count');
  if (rows[0]!.count > 0) logger.info({ batches: rows[0]!.count }, 'batches deleted');
}
