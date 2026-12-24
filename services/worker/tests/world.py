"""A user with an open batch in the test database, and storage in memory."""

import asyncio
import hashlib
import os
from collections.abc import Awaitable, Callable
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from botocore.exceptions import EndpointConnectionError

from batchid_worker.db import Connection, connect
from batchid_worker.runner import run_next_job


class MemoryStorage:
    def __init__(self) -> None:
        self.files: dict[str, bytes] = {}
        self.fail: set[str] = set()
        self.before_write: Callable[[], Awaitable[None]] | None = None

    def _check(self, operation: str) -> None:
        if operation in self.fail:
            raise EndpointConnectionError(endpoint_url="https://storage.example/secret-key")

    async def read(self, key: str) -> bytes:
        self._check("read")
        return self.files[key]

    async def write(self, key: str, content: bytes) -> None:
        if self.before_write:
            await self.before_write()
        self._check("write")
        self.files[key] = content

    async def delete(self, key: str) -> None:
        self._check("delete")
        self.files.pop(key, None)


class World:
    """One user on the Free plan (5 photos per batch) with an open batch."""

    def __init__(self, db: Connection) -> None:
        self.db = db
        self.storage = MemoryStorage()
        self.user_id = uuid4()
        self.batch_id: UUID

    async def begin(self, content: bytes, kind: str = "archive") -> tuple[UUID, UUID]:
        key, storage_key = uuid4(), f"{kind}/{uuid4()}"
        row = await self.db.fetchrow(
            "SELECT * FROM app.begin_upload($1, $2, $3, $4, 'file', $5, $6, $7)",
            self.user_id, self.batch_id, key, kind, len(content), hashlib.sha256(content).digest(), storage_key,
        )
        assert row["outcome"] == "ok"
        self.storage.files[storage_key] = content
        return key, row["object_id"]

    async def upload(self, content: bytes, kind: str = "archive") -> UUID:
        key, object_id = await self.begin(content, kind)
        image_format = "zip" if kind == "archive" else "jpeg"
        assert await self.db.fetchval(
            "SELECT app.finish_upload($1, $2, $3, $4)", self.batch_id, key, object_id, image_format
        )
        return key

    async def run(self) -> None:
        assert await run_next_job(self.db, self.storage)

    async def result(self, key: UUID) -> dict[str, Any]:
        row = await self.db.fetchrow(
            "SELECT status, rejection, accepted_count, rejected_files FROM app.uploads WHERE upload_key = $1", key
        )
        return dict(row)

    async def usage(self) -> tuple[int, int]:
        row = await self.db.fetchrow("SELECT used, reserved FROM app.usage_records WHERE user_id = $1", self.user_id)
        return tuple(row) if row else (0, 0)

    async def job(self) -> dict[str, Any]:
        return dict(await self.db.fetchrow("SELECT * FROM app.processing_jobs WHERE batch_id = $1", self.batch_id))

    async def make_due(self) -> None:
        await self.db.execute("UPDATE app.processing_jobs SET run_after = now() WHERE batch_id = $1", self.batch_id)


def run_with_world(test: Callable[[World], Awaitable[None]]) -> None:
    async def run() -> None:
        url = os.environ.get("TEST_DATABASE_URL", "")
        # These tests change data, so they refuse to run against anything but a *_test database.
        assert urlsplit(url).path.endswith("_test"), "Set TEST_DATABASE_URL to a database ending in _test."
        db = await connect(url)
        try:
            # Left over from other tests; this suite owns the queue while it runs.
            await db.execute("UPDATE app.stored_objects SET delete_after = NULL WHERE delete_after IS NOT NULL")
            await db.execute("DELETE FROM app.processing_jobs")
            world = World(db)
            await db.execute("SELECT app.ensure_user($1, $2)", world.user_id, f"{world.user_id}@example.com")
            world.batch_id = await db.fetchval(
                """INSERT INTO app.upload_batches (user_id, request_key, expires_at)
                   VALUES ($1, gen_random_uuid(), now() + interval '1 day') RETURNING id""",
                world.user_id,
            )
            await test(world)
        finally:
            await db.close()

    asyncio.run(run())
