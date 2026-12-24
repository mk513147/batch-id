"""The test photos described in docs/DATASET_LICENSES.md."""

import json
from dataclasses import dataclass
from pathlib import Path

import pytest

DATASET = Path(__file__).parents[3] / "tests/fixtures/dataset"

type Box = tuple[float, float, float, float]


@dataclass(frozen=True)
class SamplePhoto:
    id: str
    category: str
    # Drawn by people, as fractions of the photo: left, top, right, bottom.
    boxes: dict[str, list[Box]]

    def read(self) -> bytes:
        return (DATASET / "images" / f"{self.id}.jpg").read_bytes()

    def eyes(self, width: int, height: int) -> list[tuple[float, float]]:
        """Centres of the eye boxes, from left to right."""
        boxes = self.boxes.get("eye", [])
        return sorted(((box[0] + box[2]) / 2 * width, (box[1] + box[3]) / 2 * height) for box in boxes)


def load_dataset() -> list[SamplePhoto]:
    images = json.loads((DATASET / "dataset_manifest.json").read_text(encoding="utf-8"))["images"]
    photos = [SamplePhoto(image["id"], image["category"], image["boxes"]) for image in images]
    if not all((DATASET / "images" / f"{photo.id}.jpg").exists() for photo in photos):
        pytest.fail("The test photos are missing. Run: npm run dataset:download")
    return photos
