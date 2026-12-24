"""The analyse job: finds the face in one photo and proposes a crop."""

import asyncio
from functools import cache
from typing import Any
from uuid import UUID

from .db import Connection
from .jobs import Job, finish_job, renew_lease
from .storage import Storage
from .vision.analysis import Analysis, analyse_photo
from .vision.crop import Preset
from .vision.faces import FaceFinder
from .vision.photo import PhotoRejected


@cache
def face_finder() -> FaceFinder:
    """Loaded once per process. The worker runs one job at a time."""
    return FaceFinder()


async def analyse(db: Connection, storage: Storage, job: Job) -> None:
    row = await db.fetchrow(
        """
        SELECT o.storage_key, p.width_px, p.height_px, p.eye_line, p.head_height
        FROM app.images i
        JOIN app.upload_batches b ON b.id = i.batch_id
        JOIN app.crop_presets p ON p.id = b.crop_preset_id
        JOIN app.stored_objects o ON o.image_id = i.id AND o.kind = 'original' AND o.deleted_at IS NULL
        WHERE i.id = $1 AND i.status = 'processing' AND b.status = 'submitted' AND b.expires_at > now()
        """,
        job.image_id,
    )
    if row is None:
        await finish_job(db, job)
        return
    content = await storage.read(row["storage_key"])
    await renew_lease(db, job)
    preset = Preset(row["width_px"], row["height_px"], float(row["eye_line"]), float(row["head_height"]))
    try:
        analysis = await asyncio.to_thread(lambda: analyse_photo(content, preset, face_finder()))
    except PhotoRejected as error:
        async with db.transaction():
            await finish_job(db, job)
            await _fail(db, job.image_id, error.reason)
        return
    async with db.transaction():
        await finish_job(db, job)
        await db.execute(
            """
            UPDATE app.images SET status = $2, width_px = $3, height_px = $4, quality_flags = $5, detection = $6, crop = $7
            WHERE id = $1
            """,
            job.image_id,
            "needs_review" if analysis.flags else "ready",
            analysis.width,
            analysis.height,
            analysis.flags,
            _detection(analysis),
            _crop(analysis),
        )


async def abandon_analysis(db: Connection, job: Job) -> None:
    """Close the photo after the last failed attempt."""
    await _fail(db, job.image_id, "processing_failed")


async def _fail(db: Connection, image_id: UUID | None, reason: str) -> None:
    await db.execute("SELECT app.fail_image($1, $2)", image_id, reason)


def _crop(analysis: Analysis) -> dict[str, float]:
    crop = analysis.crop
    return {
        "centreX": round(crop.centre_x, 2),
        "centreY": round(crop.centre_y, 2),
        "width": round(crop.width, 2),
        "height": round(crop.height, 2),
        "angle": round(crop.angle, 2),
    }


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
