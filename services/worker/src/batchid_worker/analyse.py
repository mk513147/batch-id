"""The analyse job: finds the face in one photo and proposes a crop."""

import asyncio
from functools import cache
from typing import Any
from uuid import UUID

from .db import Connection
from .files import delete_soon, keep_file, write_file
from .jobs import Job, finish_job, renew_lease
from .storage import Storage
from .vision.analysis import Analysis, analyse_photo
from .vision.crop import Crop, Preset
from .vision.faces import FaceFinder
from .vision.photo import Photo, PhotoRejected, encode_preview, load_photo


@cache
def face_finder() -> FaceFinder:
    """Loaded once per process. The worker runs one job at a time."""
    return FaceFinder()


async def analyse(db: Connection, storage: Storage, job: Job) -> None:
    row = await db.fetchrow(
        """
        SELECT i.user_id, o.storage_key, p.width_px, p.height_px, p.eye_line, p.head_height, EXISTS (
          SELECT 1 FROM app.stored_objects WHERE image_id = i.id AND kind = 'preview' AND delete_after IS NULL
        ) AS has_preview
        FROM app.images i
        JOIN app.upload_batches b ON b.id = i.batch_id
        JOIN app.crop_presets p ON p.id = b.crop_preset_id
        JOIN app.stored_objects o ON o.image_id = i.id AND o.kind = 'original' AND o.deleted_at IS NULL
        WHERE i.id = $1 AND i.status = 'processing' AND b.status = 'submitted' AND b.expires_at > now()
        """,
        job.image_id,
    )
    if row is None or job.image_id is None:
        await finish_job(db, job)
        return
    content = await storage.read(row["storage_key"])
    await renew_lease(db, job)
    preset = Preset(row["width_px"], row["height_px"], float(row["eye_line"]), float(row["head_height"]))
    area = Crop.from_json(job.payload["area"]) if "area" in job.payload else None

    def work() -> tuple[Photo, Analysis]:
        photo = load_photo(content)
        return photo, analyse_photo(photo, preset, face_finder(), area)

    try:
        photo, analysis = await asyncio.to_thread(work)
    except PhotoRejected as error:
        async with db.transaction():
            await finish_job(db, job)
            await _fail(db, job.image_id, error.reason)
        return

    preview_id = None
    if not row["has_preview"]:
        preview = await asyncio.to_thread(encode_preview, photo)
        preview_id = await write_file(db, storage, row["user_id"], job.batch_id, "preview", "jpeg", preview)
    try:
        async with db.transaction():
            await finish_job(db, job)
            await _save(db, job, analysis)
            if preview_id:
                height, width = photo.pixels.shape[:2]
                await keep_file(db, preview_id, job.image_id, (width, height))
    except Exception:
        if preview_id and not db.is_closed():
            await delete_soon(db, [preview_id])
        raise


async def _save(db: Connection, job: Job, analysis: Analysis) -> None:
    status = "needs_review" if analysis.flags else "ready"
    await db.execute(
        """
        UPDATE app.images SET status = $2, width_px = $3, height_px = $4, quality_flags = $5, detection = $6,
          crop = $7, auto_crop = $7
        WHERE id = $1
        """,
        job.image_id,
        # A photo the user had left out stays out when the batch gets another size.
        "skipped" if job.payload.get("skipped") else status,
        analysis.width,
        analysis.height,
        analysis.flags,
        _detection(analysis),
        analysis.crop.to_json(),
    )


async def abandon_analysis(db: Connection, job: Job) -> None:
    """Close the photo after the last failed attempt."""
    # A photo that was only being aligned again keeps the crop it had.
    kept = await db.fetchval(
        """
        UPDATE app.images SET status = 'needs_review'
        WHERE id = $1 AND status = 'processing' AND crop IS NOT NULL RETURNING true
        """,
        job.image_id,
    )
    if not kept:
        await _fail(db, job.image_id, "processing_failed")


async def _fail(db: Connection, image_id: UUID | None, reason: str) -> None:
    await db.execute("SELECT app.fail_image($1, $2)", image_id, reason)


def _detection(analysis: Analysis) -> dict[str, Any]:
    """Only what the crop editor needs. The model's full set of face points is never stored."""
    face = analysis.face
    if face is None:
        return {"faces": 0}
    return {
        "faces": analysis.face_count,
        "confidence": round(face.confidence, 2),
        "box": [round(value) for value in face.box],
        "leftEye": [round(value, 1) for value in face.left_eye],
        "rightEye": [round(value, 1) for value in face.right_eye],
        "chin": [round(value, 1) for value in face.chin],
        "roll": round(face.roll, 1),
        "yaw": round(face.yaw, 1),
        "pitch": round(face.pitch, 1),
    }
