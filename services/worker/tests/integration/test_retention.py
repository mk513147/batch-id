import asyncio
import io
import os
from uuid import UUID

import pytest
from PIL import Image

from batchid_worker.cleanup import clean_up
from batchid_worker.db import Connection, connect
from batchid_worker.files import write_file
from batchid_worker.jobs import LeaseLost, claim_job, finish_job
from batchid_worker.runner import run_next_job
from world import World, run_with_world
from zips import jpeg, make_zip


def photo() -> bytes:
    """Decodable and unique, but without a face."""
    content = io.BytesIO()
    Image.frombytes("RGB", (160, 160), os.urandom(160 * 160 * 3)).save(content, "JPEG")
    return content.getvalue()


async def close(db: Connection, batch_id: UUID) -> None:
    await db.execute("SELECT app.close_batch($1)", batch_id)


async def status(w: World) -> str:
    return await w.db.fetchval("SELECT status FROM app.upload_batches WHERE id = $1", w.batch_id)


async def rows_left(w: World) -> int:
    return await w.db.fetchval(
        """
        SELECT (SELECT count(*) FROM app.images WHERE batch_id = $1)
          + (SELECT count(*) FROM app.uploads WHERE batch_id = $1)
          + (SELECT count(*) FROM app.stored_objects WHERE batch_id = $1)
          + (SELECT count(*) FROM app.processing_jobs WHERE batch_id = $1)
        """,
        w.batch_id,
    )


async def submit(w: World) -> None:
    preset = await w.db.fetchval("SELECT id FROM app.crop_presets WHERE user_id IS NULL ORDER BY id LIMIT 1")
    assert await w.db.fetchval("SELECT app.submit_batch($1, $2, $3)", w.user_id, w.batch_id, preset) == "ok"


async def expire(w: World) -> None:
    await w.db.execute(
        """
        UPDATE app.upload_batches SET created_at = now() - interval '2 days', expires_at = now() - interval '1 second'
        WHERE id = $1
        """,
        w.batch_id,
    )


def test_an_expired_batch_loses_its_files_and_everything_known_about_its_photos() -> None:
    async def scenario(w: World) -> None:
        await w.upload(photo(), "photo")
        await w.upload(photo(), "photo")
        await submit(w)
        await w.run()
        assert len(w.storage.files) == 3  # Two originals and one preview.
        await clean_up(w.db, w.storage)
        assert (await status(w), len(w.storage.files)) == ("submitted", 3)

        await expire(w)
        await clean_up(w.db, w.storage)
        assert w.storage.files == {}
        assert await rows_left(w) == 0
        batch = await w.db.fetchrow("SELECT * FROM app.upload_batches WHERE id = $1", w.batch_id)
        assert (batch["status"], batch["photo_count"]) == ("deleted", 2)
        assert batch["deleted_at"] is not None
        # Deleting photos does not give the monthly allowance back.
        assert await w.usage() == (2, 0)

    run_with_world(scenario)


def test_a_batch_is_not_reported_as_deleted_while_storage_fails() -> None:
    async def scenario(w: World) -> None:
        await w.upload(photo(), "photo")
        await w.upload(photo(), "photo")
        await close(w.db, w.batch_id)
        w.storage.fail = {"delete"}
        for _ in range(2):
            await clean_up(w.db, w.storage)
            assert (await status(w), len(w.storage.files)) == ("deleting", 2)
        w.storage.fail = set()
        # Failed deletions wait before they are tried again.
        await clean_up(w.db, w.storage)
        assert await status(w) == "deleting"
        # Only one file can be deleted at first, as after a crash in the middle.
        await w.db.execute(
            """
            UPDATE app.stored_objects SET delete_after = now()
            WHERE id = (SELECT id FROM app.stored_objects WHERE batch_id = $1 LIMIT 1)
            """,
            w.batch_id,
        )
        await clean_up(w.db, w.storage)
        assert (await status(w), len(w.storage.files)) == ("deleting", 1)
        await w.db.execute("UPDATE app.stored_objects SET delete_after = now() WHERE batch_id = $1", w.batch_id)
        await clean_up(w.db, w.storage)
        assert (await status(w), w.storage.files) == ("deleted", {})
        # Repeating the cleanup changes nothing.
        await close(w.db, w.batch_id)
        await clean_up(w.db, w.storage)
        assert await status(w) == "deleted"

    run_with_world(scenario)


@pytest.mark.parametrize("kind", ["photo", "archive"])
def test_deleting_a_batch_during_a_job_leaves_nothing_behind(kind: str) -> None:
    async def scenario(w: World) -> None:
        if kind == "photo":
            await w.upload(photo(), "photo")
            await submit(w)
        else:
            await w.upload(make_zip({"1.jpg": jpeg(), "2.jpg": jpeg()}))
        api = await connect(os.environ["TEST_DATABASE_URL"])

        async def delete_batch() -> None:
            w.storage.before_write = None
            await close(api, w.batch_id)
            # The file being written must keep the batch from being reported as deleted.
            await clean_up(api, w.storage)
            assert await status(w) == "deleting"

        w.storage.before_write = delete_batch
        try:
            await run_next_job(w.db, w.storage)
        finally:
            await api.close()
        # Whatever the job had written is due at once.
        await clean_up(w.db, w.storage)
        assert (await status(w), w.storage.files, await rows_left(w)) == ("deleted", {}, 0)
        assert (await w.usage())[1] == 0

    run_with_world(scenario)


def test_deleting_a_batch_during_the_last_failing_attempt_does_not_stop_the_worker() -> None:
    async def scenario(w: World) -> None:
        await w.upload(photo(), "photo")
        await submit(w)
        await w.db.execute("UPDATE app.processing_jobs SET attempts = max_attempts - 1 WHERE batch_id = $1", w.batch_id)

        async def delete_batch() -> None:
            await close(w.db, w.batch_id)

        w.storage.before_write = delete_batch
        w.storage.fail = {"write"}
        assert await run_next_job(w.db, w.storage)
        w.storage.fail = set()
        await clean_up(w.db, w.storage)
        assert (await status(w), w.storage.files) == ("deleted", {})

    run_with_world(scenario)


def test_a_file_still_arriving_keeps_the_batch_open_for_deletion() -> None:
    async def scenario(w: World) -> None:
        key, object_id = await w.begin(jpeg(), "photo")
        await close(w.db, w.batch_id)
        await clean_up(w.db, w.storage)
        assert (await status(w), len(w.storage.files)) == ("deleting", 1)
        assert await w.usage() == (0, 0)
        # The API must delete a file that arrives too late.
        assert not await w.db.fetchval(
            "SELECT app.finish_upload($1, $2, $3, 'jpeg')", w.batch_id, key, object_id
        )

    run_with_world(scenario)


def test_nothing_can_be_stored_for_a_closed_batch() -> None:
    async def scenario(w: World) -> None:
        await close(w.db, w.batch_id)
        with pytest.raises(LeaseLost):
            await write_file(w.db, w.storage, w.user_id, w.batch_id, "output", "jpeg", b"late")
        assert w.storage.files == {}

    run_with_world(scenario)


def test_deleting_while_a_job_ends_does_not_deadlock() -> None:
    async def scenario(w: World) -> None:
        await w.upload(photo(), "photo")
        await submit(w)
        job = await claim_job(w.db, ["analyse"])
        assert job
        api = await connect(os.environ["TEST_DATABASE_URL"])
        try:
            async with w.db.transaction():
                await finish_job(w.db, job)
                deletion = asyncio.create_task(close(api, w.batch_id))
                await asyncio.sleep(0.2)
                assert not deletion.done()
                await w.db.execute("SELECT app.fail_image($1, 'undecodable')", job.image_id)
            await deletion
        finally:
            await api.close()
        await clean_up(w.db, w.storage)
        assert await status(w) == "deleted"

    run_with_world(scenario)
