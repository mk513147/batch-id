"""Closes expired batches, deletes files whose time is up and releases what abandoned uploads were holding."""

import logging

from .db import Connection
from .storage import STORAGE_ERRORS, Storage

logger = logging.getLogger(__name__)


async def clean_up(db: Connection, storage: Storage) -> int:
    """Return how many files were deleted."""
    # One transaction for each user's rows below: locking several users at once could block other workers.
    abandoned = await db.fetch(
        """
        SELECT u.batch_id, u.upload_key, u.object_id
        FROM app.uploads u JOIN app.stored_objects o ON o.id = u.object_id
        WHERE u.status = 'uploading' AND o.delete_after <= now()
        """
    )
    for upload in abandoned:
        await db.execute("SELECT app.reject_upload($1, $2, $3, 'timed_out')", *upload.values())
    await db.execute("SELECT app.release_expired_quota()")
    expired = await db.fetch(
        "SELECT id FROM app.upload_batches WHERE status IN ('open', 'submitted') AND expires_at <= now()"
    )
    for batch in expired:
        await db.execute("SELECT app.close_batch($1)", batch["id"])
    deleted = 0
    while (result := await _delete_next(db, storage)) is not None:
        deleted += result
    if finished := await db.fetchval("SELECT app.finish_deleted_batches()"):
        logger.info("batches deleted: %s", finished)
    return deleted


async def _delete_next(db: Connection, storage: Storage) -> bool | None:
    """Delete one file: True if deleted, False if storage failed, None if nothing is due."""
    async with db.transaction():
        # Locked, so an upload cannot be accepted while its file is being deleted.
        row = await db.fetchrow(
            """
            SELECT id, storage_key, delete_attempts FROM app.stored_objects
            WHERE deleted_at IS NULL AND delete_after <= now()
            ORDER BY delete_after LIMIT 1 FOR UPDATE SKIP LOCKED
            """
        )
        if row is None:
            return None
        try:
            await storage.delete(row["storage_key"])
        except STORAGE_ERRORS as error:
            logger.warning("file not deleted, will retry: %s %s", row["id"], type(error).__name__)
            await db.execute(
                """
                UPDATE app.stored_objects SET delete_attempts = delete_attempts + 1,
                  delete_after = now() + least(interval '1 minute' * power(2, least(delete_attempts, 10)), interval '6 hours')
                WHERE id = $1
                """,
                row["id"],
            )
            return False
        await db.execute("UPDATE app.stored_objects SET deleted_at = now() WHERE id = $1", row["id"])
        return True
