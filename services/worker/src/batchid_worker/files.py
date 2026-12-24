"""Stores files so that an interrupted job never leaves one behind."""

import zlib
from uuid import UUID, uuid4

from .db import Connection
from .jobs import LeaseLost
from .storage import Storage

# How long a slow job may hold files it has not finished with.
TIME_ALLOWED = "6 hours"
_FOLDERS = {"original": "photo", "preview": "preview", "output": "output"}


async def write_file(
    db: Connection, storage: Storage, user_id: UUID, batch_id: UUID, kind: str, image_format: str, content: bytes
) -> UUID:
    """Write a file that is deleted later unless keep_file is called."""
    key = f"{_FOLDERS[kind]}/{uuid4()}"
    object_id = await db.fetchval(
        f"""
        INSERT INTO app.stored_objects (user_id, batch_id, kind, storage_key, byte_size, format, crc32, delete_after)
        SELECT $1, id, $3, $4, $5, $6, $7, now() + interval '{TIME_ALLOWED}' FROM app.upload_batches
        WHERE id = $2 AND status IN ('open', 'submitted') FOR SHARE
        RETURNING id
        """,
        user_id,
        batch_id,
        kind,
        key,
        len(content),
        image_format,
        zlib.crc32(content),
    )
    # The lock above makes a batch wait for this file before it can be reported as deleted.
    if object_id is None:
        raise LeaseLost
    try:
        await storage.write(key, content)
    except Exception:
        # Storage may have received the file even though it reported a failure.
        if not db.is_closed():
            await delete_soon(db, [object_id])
        raise
    return object_id


async def keep_file(
    db: Connection, object_id: UUID, image_id: UUID, size: tuple[int, int], dpi: int | None = None
) -> None:
    """Link a written file to its photo, which cancels its deletion."""
    kept = await db.fetchval(
        """
        UPDATE app.stored_objects SET image_id = $2, width_px = $3, height_px = $4, dpi = $5, delete_after = NULL
        WHERE id = $1 AND deleted_at IS NULL AND delete_after > now() RETURNING true
        """,
        object_id,
        image_id,
        *size,
        dpi,
    )
    if not kept:
        raise RuntimeError("the file is no longer available")


async def delete_soon(db: Connection, object_ids: list[UUID]) -> None:
    """Hand files to cleanup, except any that have since been linked to a photo."""
    await db.execute(
        "UPDATE app.stored_objects SET delete_after = now() WHERE id = ANY($1) AND delete_after IS NOT NULL",
        object_ids,
    )
