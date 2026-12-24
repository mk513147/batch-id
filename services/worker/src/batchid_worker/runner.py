"""The worker's main loop: one job at a time, with regular cleanup."""

import asyncio
import logging
import time

import asyncpg

from .analyse import abandon_analysis, analyse
from .cleanup import clean_up
from .config import Config
from .db import Connection, connect
from .extract import abandon_archive, extract_archive
from .jobs import Job, LeaseLost, claim_job, finish_job, retry_job_later
from .render import abandon_render, render
from .storage import S3Storage, Storage

logger = logging.getLogger(__name__)

POLL_SECONDS = 2
CLEANUP_SECONDS = 10
RECONNECT_SECONDS = 10
DATABASE_ERRORS = (OSError, TimeoutError, asyncpg.PostgresError, asyncpg.InterfaceError)
HANDLERS = {
    "extract_archive": (extract_archive, abandon_archive),
    "analyse": (analyse, abandon_analysis),
    "render": (render, abandon_render),
}


async def run_next_job(db: Connection, storage: Storage) -> Job | None:
    """Claim and run one job. Failures are recorded, not raised, unless the database is unavailable."""
    job = await claim_job(db, list(HANDLERS))
    if job is None:
        return None
    handle, abandon = HANDLERS[job.kind]
    started = time.monotonic()
    error_code = None
    try:
        # A job that keeps killing the worker never reports a failure, so attempts are checked first.
        if job.attempt > job.max_attempts:
            raise RuntimeError("too many attempts")
        await handle(db, storage, job)
    except LeaseLost:
        logger.warning("job %s is no longer needed here", job.id)
        return job
    except Exception as error:
        if db.is_closed():
            raise
        error_code = type(error).__name__
        # Only the type is logged: messages can contain file names or storage keys.
        logger.error("job %s attempt %s failed: %s", job.id, job.attempt, error_code)
        if job.attempt < job.max_attempts:
            await retry_job_later(db, job, error_code)
        else:
            try:
                async with db.transaction():
                    await finish_job(db, job, error_code)
                    await abandon(db, job)
            except LeaseLost:
                logger.warning("job %s is no longer needed here", job.id)
                return job
    logger.info("job %s %s attempt %s took %.1fs", job.id, job.kind, job.attempt, time.monotonic() - started)
    return job


async def run_worker(config: Config, stop: asyncio.Event) -> None:
    """Work until stopped, reconnecting after database failures. The current job is always finished."""
    storage = S3Storage(config.storage)
    logger.info("worker started")
    while not stop.is_set():
        try:
            db = await connect(config.database_url)
            try:
                await _work(db, storage, stop)
            finally:
                await db.close(timeout=5)
        except DATABASE_ERRORS as error:
            logger.error("database unavailable: %s", type(error).__name__)
            await _wait(stop, RECONNECT_SECONDS)
    logger.info("worker stopped")


async def _work(db: Connection, storage: Storage, stop: asyncio.Event) -> None:
    next_cleanup = 0.0
    while not stop.is_set():
        job = await run_next_job(db, storage)
        if job or time.monotonic() >= next_cleanup:
            await clean_up(db, storage)
            next_cleanup = time.monotonic() + CLEANUP_SECONDS
        if job is None:
            await _wait(stop, POLL_SECONDS)


async def _wait(stop: asyncio.Event, seconds: float) -> None:
    try:
        await asyncio.wait_for(stop.wait(), seconds)
    except TimeoutError:
        pass
