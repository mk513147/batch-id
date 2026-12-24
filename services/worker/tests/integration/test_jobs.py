import asyncio
import hashlib
import json
import os
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import pytest
from botocore.exceptions import EndpointConnectionError

from batchid_worker.cleanup import clean_up
from batchid_worker.db import Connection, connect
from batchid_worker.jobs import LeaseLost, claim_job, renew_lease
from batchid_worker.runner import run_next_job
from zips import jpeg, make_zip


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


def test_extracts_photos_and_charges_only_those() -> None:
    async def scenario(w: World) -> None:
        existing, same = jpeg(), jpeg()
        await w.upload(existing, "photo")
        files = {"1.jpg": jpeg(), "2.jpg": same, "copy.jpg": same, "old.jpg": existing, "notes.txt": b"hello"}
        key = await w.upload(make_zip(files))
        await w.run()
        result = await w.result(key)
        assert (result["status"], result["accepted_count"]) == ("accepted", 2)
        reasons = {f["name"]: f["reason"] for f in result["rejected_files"]}
        assert reasons == {"notes.txt": "unsupported_type", "copy.jpg": "duplicate", "old.jpg": "duplicate"}
        assert await w.usage() == (3, 0)
        assert (await w.job())["status"] == "succeeded"
        await clean_up(w.db, w.storage)
        assert sorted(w.storage.files.values()) == sorted([existing, same, files["1.jpg"]])

    run_with_world(scenario)


def test_duplicates_do_not_count_towards_the_limit() -> None:
    async def scenario(w: World) -> None:
        photos = {f"{i}.jpg": jpeg() for i in range(5)}
        key = await w.upload(make_zip({**photos, "copy.jpg": photos["0.jpg"]}))
        await w.run()
        assert (await w.result(key))["accepted_count"] == 5
        assert await w.usage() == (5, 0)

    run_with_world(scenario)


def test_rejects_an_archive_above_the_photo_limit_without_charging() -> None:
    async def scenario(w: World) -> None:
        key = await w.upload(make_zip({f"{i}.jpg": jpeg() for i in range(6)}))
        await w.run()
        assert (await w.result(key))["rejection"] == "batch_limit"
        assert await w.usage() == (0, 0)
        await clean_up(w.db, w.storage)
        assert w.storage.files == {}

    run_with_world(scenario)


def test_archives_processed_in_parallel_cannot_exceed_the_batch_limit() -> None:
    async def scenario(w: World) -> None:
        keys = [await w.upload(make_zip({f"{i}.jpg": jpeg() for i in range(3)})) for _ in range(2)]
        second_worker = await connect(os.environ["TEST_DATABASE_URL"])
        try:
            jobs = await asyncio.gather(run_next_job(w.db, w.storage), run_next_job(second_worker, w.storage))
        finally:
            await second_worker.close()
        assert all(jobs)
        assert sorted([(await w.result(k))["status"] for k in keys]) == ["accepted", "rejected"]
        assert await w.usage() == (3, 0)

    run_with_world(scenario)


@pytest.mark.parametrize(
    ("content", "reason"),
    [(b"PK\x03\x04 broken", "invalid_archive"), (make_zip({"a.txt": b"text"}), "no_photos")],
)
def test_rejects_useless_archives(content: bytes, reason: str) -> None:
    async def scenario(w: World) -> None:
        key = await w.upload(content)
        await w.run()
        assert (await w.result(key))["rejection"] == reason
        assert (await w.job())["status"] == "succeeded"

    run_with_world(scenario)


def test_retries_after_storage_fails_midway_and_charges_once(caplog: pytest.LogCaptureFixture) -> None:
    async def scenario(w: World) -> None:
        key = await w.upload(make_zip({"family.jpg": jpeg(), "2.jpg": jpeg()}))
        writes = 0

        async def fail_second_write() -> None:
            nonlocal writes
            writes += 1
            w.storage.fail = {"write"} if writes == 2 else set()

        w.storage.before_write = fail_second_write
        await w.run()
        job = await w.job()
        assert (job["status"], job["attempts"], job["last_error_code"]) == ("queued", 1, "EndpointConnectionError")
        assert (await w.result(key))["status"] == "extracting"
        await w.make_due()
        await w.run()
        assert (await w.result(key))["accepted_count"] == 2
        assert await w.usage() == (2, 0)
        await clean_up(w.db, w.storage)
        assert len(w.storage.files) == 2

    run_with_world(scenario)
    assert "family" not in caplog.text and "secret-key" not in caplog.text


def test_gives_up_after_the_last_attempt_and_returns_the_quota() -> None:
    async def scenario(w: World) -> None:
        key = await w.upload(make_zip({"1.jpg": jpeg()}))
        w.storage.fail = {"write"}
        for _ in range(3):
            await w.make_due()
            await w.run()
        assert (await w.job())["status"] == "failed"
        assert (await w.result(key))["rejection"] == "processing_failed"
        assert await w.usage() == (0, 0)
        assert await run_next_job(w.db, w.storage) is None

    run_with_world(scenario)


def test_a_crashed_worker_loses_its_job_to_the_next_one() -> None:
    async def scenario(w: World) -> None:
        key = await w.upload(make_zip({"1.jpg": jpeg()}))
        crashed = await claim_job(w.db, ["extract_archive"])
        assert crashed
        assert await claim_job(w.db, ["extract_archive"]) is None
        await w.db.execute("UPDATE app.processing_jobs SET lease_expires_at = now() WHERE id = $1", crashed.id)
        await w.run()
        assert (await w.result(key))["accepted_count"] == 1
        with pytest.raises(LeaseLost):
            await renew_lease(w.db, crashed)

    run_with_world(scenario)


def test_a_job_that_always_kills_the_worker_is_abandoned() -> None:
    async def scenario(w: World) -> None:
        key = await w.upload(make_zip({"1.jpg": jpeg()}))
        for _ in range(3):
            assert await claim_job(w.db, ["extract_archive"])
            await w.db.execute("UPDATE app.processing_jobs SET lease_expires_at = now()")
        await w.run()
        assert (await w.result(key))["rejection"] == "processing_failed"

    run_with_world(scenario)


def test_cleanup_ends_abandoned_uploads_and_retries_failed_deletions() -> None:
    async def scenario(w: World) -> None:
        key, object_id = await w.begin(jpeg(), "photo")
        assert await w.usage() == (0, 1)
        await w.db.execute("UPDATE app.stored_objects SET delete_after = now() WHERE id = $1", object_id)
        w.storage.fail = {"delete"}
        assert await clean_up(w.db, w.storage) == 0
        assert (await w.result(key))["rejection"] == "timed_out"
        assert await w.usage() == (0, 0)
        row = await w.db.fetchrow("SELECT * FROM app.stored_objects WHERE id = $1", object_id)
        assert row["deleted_at"] is None and row["delete_attempts"] == 1
        w.storage.fail = set()
        await w.db.execute("UPDATE app.stored_objects SET delete_after = now() WHERE id = $1", object_id)
        assert await clean_up(w.db, w.storage) == 1
        assert w.storage.files == {}
        assert await clean_up(w.db, w.storage) == 0

    run_with_world(scenario)


def test_every_rejection_reason_is_known_to_the_web_app() -> None:
    """The reasons are defined in SQL and in packages/contracts, which must agree."""

    async def scenario(w: World) -> None:
        definition = await w.db.fetchval(
            "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'uploads_rejection_check'"
        )
        root = os.path.join(os.path.dirname(__file__), "../../../..")
        with open(os.path.join(root, "packages/contracts/src/uploads.ts"), encoding="utf-8") as file:
            block = file.read().split("rejectionSchema = z.enum([")[1].split("]")[0]
        contract = set(json.loads("[" + block.replace("'", '"').strip().rstrip(",") + "]"))
        assert contract == {part.split("'")[0] for part in definition.split("'")[1::2]}

    run_with_world(scenario)
