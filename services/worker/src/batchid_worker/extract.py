"""The extract_archive job: turns an uploaded ZIP file into photos in its batch."""

import asyncio
import hashlib
from dataclasses import dataclass
from typing import Any
from uuid import UUID, uuid4

from .archive import MAX_REPORTED_FILES, ArchiveRejected, Candidate, FileRejected, PhotoArchive
from .db import Connection
from .jobs import Job, finish_job, renew_lease
from .storage import Storage

# How long a slow extraction may hold quota and unfinished files.
TIME_ALLOWED = "6 hours"


@dataclass(frozen=True)
class _Upload:
    batch_id: UUID
    key: UUID
    user_id: UUID
    object_id: UUID
    storage_key: str
    batch_open: bool
    max_file_bytes: int
    max_unzipped_bytes: int


async def _load(db: Connection, job: Job) -> _Upload | None:
    row = await db.fetchrow(
        """
        SELECT u.batch_id, u.upload_key, u.user_id, u.object_id, o.storage_key,
          b.status IN ('open', 'submitted') AND b.expires_at > now(), p.max_file_bytes, p.max_unzipped_bytes
        FROM app.uploads u
        JOIN app.stored_objects o ON o.id = u.object_id
        JOIN app.upload_batches b ON b.id = u.batch_id
        JOIN app.subscriptions s ON s.user_id = u.user_id AND s.ended_at IS NULL
        JOIN app.plans p ON p.id = s.plan_id
        WHERE u.batch_id = $1 AND u.upload_key = $2 AND u.status = 'extracting'
        """,
        job.batch_id,
        UUID(job.payload["uploadKey"]),
    )
    return _Upload(*row.values()) if row else None


async def _reject(db: Connection, upload: _Upload, reason: str) -> None:
    await db.execute(
        "SELECT app.reject_upload($1, $2, $3, $4)",
        upload.batch_id,
        upload.key,
        upload.object_id,
        reason,
    )
    await delete_soon(db, [upload.object_id])


async def delete_soon(db: Connection, object_ids: list[UUID]) -> None:
    """Hand files to cleanup, except any that have since been linked to a photo."""
    await db.execute(
        "UPDATE app.stored_objects SET delete_after = now() WHERE id = ANY($1) AND delete_after IS NOT NULL",
        object_ids,
    )


async def abandon_archive(db: Connection, job: Job) -> None:
    """Close the upload after the last failed attempt."""
    if upload := await _load(db, job):
        await _reject(db, upload, "processing_failed")


async def extract_archive(db: Connection, storage: Storage, job: Job) -> None:
    upload = await _load(db, job)
    if upload is None:
        await finish_job(db, job)
        return
    stored: list[UUID] = []
    try:
        await _extract(db, storage, job, upload, stored)
    except ArchiveRejected as error:
        async with db.transaction():
            await finish_job(db, job)
            await _reject(db, upload, error.reason)
            await delete_soon(db, stored)
    except Exception:
        # Best effort: these files are also scheduled for deletion when they are created.
        if not db.is_closed():
            await delete_soon(db, stored)
        raise


async def _extract(db: Connection, storage: Storage, job: Job, upload: _Upload, stored: list[UUID]) -> None:
    if not upload.batch_open:
        raise ArchiveRejected("batch_closed")
    archive_content = await storage.read(upload.storage_key)
    await renew_lease(db, job)
    # Decompression runs in a thread so the event loop stays responsive.
    archive = await asyncio.to_thread(PhotoArchive, archive_content, upload.max_file_bytes, upload.max_unzipped_bytes)
    candidates, rejected = await asyncio.to_thread(archive.inspect)

    # Every photo is read twice. The first pass finds duplicates and damaged files, so quota is
    # reserved, and the limits applied, only for photos that will really be added.
    rows = await db.fetch("SELECT content_sha256 FROM app.images WHERE batch_id = $1", upload.batch_id)
    seen = {bytes(row[0]) for row in rows}
    accepted: list[tuple[Candidate, bytes]] = []
    for candidate in candidates:
        await renew_lease(db, job)
        try:
            digest = await asyncio.to_thread(_digest, archive, candidate)
            if digest in seen:
                raise FileRejected("duplicate")
            seen.add(digest)
            accepted.append((candidate, digest))
        except FileRejected as error:
            rejected.append({"name": candidate.name, "reason": error.reason})
    if accepted:
        await _reserve_quota(db, upload, len(accepted))

    photos: list[dict[str, Any]] = []
    for candidate, digest in accepted:
        await renew_lease(db, job)
        content = await asyncio.to_thread(archive.read, candidate)
        object_id = await _store(db, storage, upload, candidate, content, stored)
        photos.append(
            {"objectId": str(object_id), "name": candidate.name, "format": candidate.format, "sha256": digest.hex()}
        )

    async with db.transaction():
        await finish_job(db, job)
        await db.execute(
            "SELECT app.finish_extraction($1, $2, $3, $4)",
            upload.batch_id,
            upload.key,
            photos,
            rejected[:MAX_REPORTED_FILES],
        )
        await delete_soon(db, [upload.object_id])


def _digest(archive: PhotoArchive, candidate: Candidate) -> bytes:
    return hashlib.sha256(archive.read(candidate)).digest()


async def _reserve_quota(db: Connection, upload: _Upload, count: int) -> None:
    row = await db.fetchrow(
        f"SELECT * FROM app.reserve_quota($1, $2, $3, $4, interval '{TIME_ALLOWED}')",
        upload.user_id,
        upload.batch_id,
        upload.key,
        count,
    )
    # in_progress: an earlier attempt at this job already reserved the same photos.
    if row["outcome"] not in ("ok", "in_progress"):
        raise ArchiveRejected(row["outcome"])


async def _store(
    db: Connection, storage: Storage, upload: _Upload, candidate: Candidate, photo: bytes, stored: list[UUID]
) -> UUID:
    key = f"photo/{uuid4()}"
    object_id = await db.fetchval(
        f"""
        INSERT INTO app.stored_objects (user_id, batch_id, kind, storage_key, byte_size, format, delete_after)
        VALUES ($1, $2, 'original', $3, $4, $5, now() + interval '{TIME_ALLOWED}') RETURNING id
        """,
        upload.user_id,
        upload.batch_id,
        key,
        len(photo),
        candidate.format,
    )
    stored.append(object_id)
    await storage.write(key, photo)
    return object_id
