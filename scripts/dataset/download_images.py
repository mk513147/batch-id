"""Downloads the test photos listed in the manifest and verifies each one. Never commit or share them."""

import hashlib
import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DATASET = Path(__file__).parents[2] / "tests/fixtures/dataset"
IMAGE_URL = "https://open-images-dataset.s3.amazonaws.com/validation/{}.jpg"


def matches(path: Path, sha256: str) -> bool:
    return path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() == sha256


def download(image: dict[str, str]) -> bool:
    path = DATASET / "images" / f"{image['id']}.jpg"
    if not matches(path, image["sha256"]):
        with urllib.request.urlopen(IMAGE_URL.format(image["id"]), timeout=30) as response:
            path.write_bytes(response.read())
    return matches(path, image["sha256"])


def main() -> int:
    images = json.loads((DATASET / "dataset_manifest.json").read_text(encoding="utf-8"))["images"]
    (DATASET / "images").mkdir(exist_ok=True)
    with ThreadPoolExecutor(8) as pool:
        results = list(pool.map(download, images))
    print(f"{sum(results)} of {len(images)} photos are present and verified")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
