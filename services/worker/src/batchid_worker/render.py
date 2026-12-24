"""The render job: makes the final photo and stores it."""

import asyncio

from .db import Connection
from .files import delete_soon, keep_file, write_file
from .jobs import Job, finish_job, renew_lease
from .storage import Storage
from .vision.crop import Crop
from .vision.render import render_photo


async def render(db: Connection, storage: Storage, job: Job) -> None:
    row = await db.fetchrow(
        """
        SELECT i.user_id, i.crop, o.storage_key, p.width_px, p.height_px, p.dpi
        FROM app.images i
        JOIN app.upload_batches b ON b.id = i.batch_id
        JOIN app.crop_presets p ON p.id = b.crop_preset_id
        JOIN app.stored_objects o ON o.image_id = i.id AND o.kind = 'original' AND o.deleted_at IS NULL
        WHERE i.id = $1 AND i.status IN ('ready', 'needs_review') AND b.status = 'submitted' AND b.expires_at > now()
        """,
        job.image_id,
    )
    if row is None or job.image_id is None:
        await finish_job(db, job)
        return
    content = await storage.read(row["storage_key"])
    await renew_lease(db, job)
    crop, size, image_format = Crop.from_json(row["crop"]), (row["width_px"], row["height_px"]), job.payload["format"]
    result = await asyncio.to_thread(render_photo, content, crop, size, row["dpi"], image_format)
    object_id = await write_file(db, storage, row["user_id"], job.batch_id, "output", image_format, result)
    try:
        async with db.transaction():
            # Fails if the crop has changed since: changing it deletes this job.
            await finish_job(db, job)
            await keep_file(db, object_id, job.image_id, size, row["dpi"])
    except Exception:
        if not db.is_closed():
            await delete_soon(db, [object_id])
        raise


async def abandon_render(_db: Connection, _job: Job) -> None:
    """Nothing to undo. The API reports a failed job as a failed export."""
