import io
import json
from typing import Any
from uuid import UUID

import numpy as np
import pytest
from PIL import Image

from batchid_worker import analyse
from batchid_worker.cleanup import clean_up
from batchid_worker.jobs import claim_job
from batchid_worker.runner import run_next_job
from batchid_worker.vision.faces import Face
from world import World, run_with_world

PRESET = UUID("00000000-0000-4000-8000-000000000001")
FACE = Face(
    left_eye=(770, 800), right_eye=(830, 800), chin=(800, 1000), box=(650, 700, 950, 1000),
    roll=5, yaw=0, pitch=0, confidence=0.9,
)


class Finder:
    def __init__(self, *faces: Face) -> None:
        self.faces = list(faces)

    def find(self, _: np.ndarray) -> list[Face]:
        return self.faces


def noise(seed: int = 1, size: int = 1200) -> bytes:
    pixels = np.random.default_rng(seed).integers(0, 255, (size, size, 3), dtype=np.uint8)
    content = io.BytesIO()
    Image.fromarray(pixels).save(content, "JPEG")
    return content.getvalue()


@pytest.fixture
def one_face(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(analyse, "face_finder", lambda: Finder(FACE))


async def submit(w: World, *photos: bytes) -> None:
    for photo in photos:
        await w.upload(photo, "photo")
    assert await w.db.fetchval("SELECT app.submit_batch($1, $2, $3)", w.user_id, w.batch_id, PRESET) == "ok"


async def images(w: World) -> list[dict[str, Any]]:
    rows = await w.db.fetch("SELECT * FROM app.images WHERE batch_id = $1 ORDER BY created_at", w.batch_id)
    return [dict(row) for row in rows]


def test_saves_the_crop_and_only_the_points_an_editor_needs(one_face: None) -> None:
    async def scenario(w: World) -> None:
        photo = noise()
        await submit(w, photo)
        await w.run()
        [image] = await images(w)
        assert (image["status"], image["quality_flags"]) == ("ready", [])
        assert (image["width_px"], image["height_px"]) == (1200, 1200)
        assert set(image["crop"]) == {"centreX", "centreY", "width", "height", "angle"}
        assert image["crop"]["angle"] == 5
        assert set(image["detection"]) == {
            "faces", "confidence", "box", "leftEye", "rightEye", "chin", "roll", "yaw", "pitch",
        }
        assert (await w.job())["status"] == "succeeded"
        # The original is never changed.
        assert [w.storage.files[key] for key in w.storage.files if key.startswith("photo/")] == [photo]
        assert len([key for key in w.storage.files if key.startswith("preview/")]) == 1
        assert await w.usage() == (1, 0)

    run_with_world(scenario)


def test_the_real_models_send_a_photo_without_a_face_for_review() -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise())
        await w.run()
        [image] = await images(w)
        assert (image["status"], image["quality_flags"]) == ("needs_review", ["no_face"])
        assert image["detection"] == {"faces": 0}
        assert image["crop"]["height"] == 1200

    run_with_world(scenario)


def test_a_damaged_photo_fails_alone_and_is_given_back(one_face: None, caplog: pytest.LogCaptureFixture) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise()[:5000], noise(2))
        assert await w.usage() == (2, 0)
        await w.run()
        await w.run()
        results = [(image["status"], image["error_code"]) for image in await images(w)]
        assert results == [("failed", "unreadable"), ("ready", None)]
        assert await w.usage() == (1, 0)

    run_with_world(scenario)
    assert "ERROR" not in caplog.text


def test_storage_failures_are_retried_and_then_reported(one_face: None) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise())
        w.storage.fail = {"read"}
        await w.run()
        assert (await images(w))[0]["status"] == "processing"
        for _ in range(2):
            await w.make_due()
            await w.run()
        [image] = await images(w)
        assert (image["status"], image["error_code"]) == ("failed", "processing_failed")
        assert await w.usage() == (0, 0)

    run_with_world(scenario)


def test_a_photo_that_always_kills_the_worker_is_given_up(one_face: None) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise())
        for _ in range(3):
            assert await claim_job(w.db, ["analyse"])
            await w.db.execute("UPDATE app.processing_jobs SET lease_expires_at = now()")
        await w.run()
        assert (await images(w))[0]["status"] == "failed"

    run_with_world(scenario)


def test_expired_batches_are_not_analysed(one_face: None) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise())
        await w.db.execute(
            "UPDATE app.upload_batches SET created_at = now() - interval '2 days', expires_at = now() WHERE id = $1",
            w.batch_id,
        )
        w.storage.fail = {"read"}
        await w.run()
        assert (await w.job())["status"] == "succeeded"
        assert (await images(w))[0]["detection"] is None

    run_with_world(scenario)


def test_logs_contain_no_face_positions(one_face: None, caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level("DEBUG", logger="batchid_worker")

    async def scenario(w: World) -> None:
        await submit(w, noise())
        await w.run()

    run_with_world(scenario)
    assert "analyse" in caplog.text
    assert not any(word in caplog.text for word in ("leftEye", "770", "chin", json.dumps([800, 1000])))


async def change(w: World, call: str, *values: object) -> Any:
    return await w.db.fetchval(f"SELECT app.{call}", w.user_id, w.batch_id, *values)


async def outputs(w: World) -> list[tuple[str, bytes]]:
    """Final photos that have not been given up."""
    rows = await w.db.fetch(
        """SELECT storage_key, format FROM app.stored_objects
           WHERE batch_id = $1 AND kind = 'output' AND delete_after IS NULL""",
        w.batch_id,
    )
    return [(row["format"], w.storage.files[row["storage_key"]]) for row in rows]


def test_exports_the_current_crop_from_the_original(one_face: None) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise())
        await w.run()
        assert await change(w, "export_batch($1, $2, 'png', false)") == "format_not_allowed"
        assert await change(w, "export_batch($1, $2, 'jpeg', false)") == "ok"
        assert await change(w, "export_batch($1, $2, 'jpeg', false)") == "ok"
        await w.run()
        [(image_format, content)] = await outputs(w)
        assert (image_format, Image.open(io.BytesIO(content)).size) == ("jpeg", (413, 531))
        # Exporting again does not repeat finished work.
        assert await change(w, "export_batch($1, $2, 'jpeg', false)") == "ok"
        assert await run_next_job(w.db, w.storage) is None
        assert await w.usage() == (1, 0)

    run_with_world(scenario)


def test_changing_the_crop_removes_the_final_photo(one_face: None) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise())
        await w.run()
        [image] = await images(w)
        await change(w, "export_batch($1, $2, 'jpeg', false)")
        await w.run()
        crop = {**image["crop"], "angle": 0}
        await w.db.execute(
            "SELECT app.save_crops($1, $2, $3, true)", w.user_id, w.batch_id, [{"id": str(image["id"]), "crop": crop}]
        )
        assert await outputs(w) == []
        await clean_up(w.db, w.storage)
        assert not [key for key in w.storage.files if key.startswith("output/")]
        assert await change(w, "reset_crop($1, $2, $3)", image["id"]) == "ok"
        assert (await images(w))[0]["crop"] == image["crop"]

    run_with_world(scenario)


def test_a_crop_changed_during_rendering_never_saves_the_old_result(one_face: None) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise())
        await w.run()
        [image] = await images(w)
        await change(w, "export_batch($1, $2, 'jpeg', false)")

        async def edit_meanwhile() -> None:
            await change(w, "reset_crop($1, $2, $3)", image["id"])

        w.storage.before_write = edit_meanwhile
        await w.run()
        assert await outputs(w) == []
        await clean_up(w.db, w.storage)
        assert not [key for key in w.storage.files if key.startswith("output/")]

    run_with_world(scenario)


def test_too_few_pixels_are_never_enlarged_without_permission(one_face: None) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise())
        await w.run()
        await w.db.execute("""UPDATE app.images SET crop = crop || '{"width": 80, "height": 103}'""")
        assert await change(w, "export_batch($1, $2, 'jpeg', false)") == "empty"
        assert await change(w, "export_batch($1, $2, 'jpeg', true)") == "ok"
        await w.run()
        assert len(await outputs(w)) == 1

    run_with_world(scenario)


def test_another_size_recalculates_crops_but_keeps_skipped_photos_out(one_face: None) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise(), noise(2))
        await w.run()
        await w.run()
        first, second = await images(w)
        assert await change(w, "skip_photo($1, $2, $3, true)", second["id"]) == "ok"
        square = UUID("00000000-0000-4000-8000-000000000002")
        assert await change(w, "change_size($1, $2, $3)", square) == "ok"
        assert await change(w, "export_batch($1, $2, 'jpeg', false)") == "busy"
        await w.run()
        await w.run()
        results = await images(w)
        assert {image["id"]: image["status"] for image in results} == {first["id"]: "ready", second["id"]: "skipped"}
        assert all(image["crop"]["width"] == image["crop"]["height"] for image in results)
        # Previews do not depend on the size, so each photo still has one.
        assert len([key for key in w.storage.files if key.startswith("preview/")]) == 2

    run_with_world(scenario)


def test_a_failed_second_alignment_keeps_the_photo(one_face: None) -> None:
    async def scenario(w: World) -> None:
        await submit(w, noise())
        await w.run()
        [image] = await images(w)
        assert await change(w, "realign_photo($1, $2, $3, $4)", image["id"], image["crop"]) == "ok"
        assert await change(w, "realign_photo($1, $2, $3, $4)", image["id"], image["crop"]) == "busy"
        w.storage.fail = {"read"}
        for _ in range(3):
            await w.make_due()
            await w.run()
        [after] = await images(w)
        assert (after["status"], after["crop"]) == ("needs_review", image["crop"])
        assert await w.usage() == (1, 0)

    run_with_world(scenario)
