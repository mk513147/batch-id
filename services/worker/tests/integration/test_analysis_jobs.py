import io
import json
from typing import Any
from uuid import UUID

import numpy as np
import pytest
from PIL import Image

from batchid_worker import analyse
from batchid_worker.jobs import claim_job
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
        assert list(w.storage.files.values()) == [photo]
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
