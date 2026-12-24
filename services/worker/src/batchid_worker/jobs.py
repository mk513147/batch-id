"""The job queue in PostgreSQL. A crashed worker's job is claimed again when its lease expires."""

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from .db import Connection

LEASE = "5 minutes"


class LeaseLost(Exception):
    """Another worker has taken over this job, or its batch or crop has changed."""


@dataclass(frozen=True)
class Job:
    id: UUID
    batch_id: UUID
    # Set for jobs about one photo.
    image_id: UUID | None
    kind: str
    payload: dict[str, Any]
    # Also identifies this claim: a worker that lost its lease has an older number.
    attempt: int
    max_attempts: int


async def claim_job(db: Connection, kinds: list[str]) -> Job | None:
    row = await db.fetchrow(
        f"""
        UPDATE app.processing_jobs SET status = 'running', attempts = attempts + 1,
          lease_expires_at = now() + interval '{LEASE}'
        WHERE id = (
          SELECT id FROM app.processing_jobs
          WHERE kind = ANY($1) AND ((status = 'queued' AND run_after <= now())
            OR (status = 'running' AND lease_expires_at <= now()))
          ORDER BY run_after LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING id, batch_id, image_id, kind, payload, attempts, max_attempts
        """,
        kinds,
    )
    return Job(*row.values()) if row else None


async def renew_lease(db: Connection, job: Job) -> None:
    renewed = await db.fetchval(
        f"""
        UPDATE app.processing_jobs SET lease_expires_at = now() + interval '{LEASE}'
        WHERE id = $1 AND status = 'running' AND attempts = $2 RETURNING true
        """,
        job.id,
        job.attempt,
    )
    if not renewed:
        raise LeaseLost


async def finish_job(db: Connection, job: Job, error_code: str | None = None) -> None:
    """Close the job. Run it first in the transaction that records the job's result."""
    # Database functions lock the user before anything else. Doing the same here prevents deadlocks.
    await db.execute(
        """
        SELECT 1 FROM app.users
        WHERE id = (SELECT user_id FROM app.upload_batches WHERE id = $1) FOR NO KEY UPDATE
        """,
        job.batch_id,
    )
    closed = await db.fetchval(
        """
        UPDATE app.processing_jobs SET status = $3, last_error_code = $4, lease_expires_at = NULL, finished_at = now()
        WHERE id = $1 AND status = 'running' AND attempts = $2 RETURNING true
        """,
        job.id,
        job.attempt,
        "failed" if error_code else "succeeded",
        error_code,
    )
    if not closed:
        raise LeaseLost


async def retry_job_later(db: Connection, job: Job, error_code: str) -> None:
    await db.execute(
        """
        UPDATE app.processing_jobs SET status = 'queued', last_error_code = $3, lease_expires_at = NULL,
          run_after = now() + make_interval(secs => 10 * power(3, $2 - 1))
        WHERE id = $1 AND status = 'running' AND attempts = $2
        """,
        job.id,
        job.attempt,
        error_code,
    )
