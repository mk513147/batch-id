"""Makes phone-sized and unusual photos, and Python's version of each final photo: work/samples."""

import hashlib
import io
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).parents[1]
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "services/worker/src"))
from batchid_worker.vision.crop import Crop  # noqa: E402
from batchid_worker.vision.render import render_photo  # noqa: E402

OUT = HERE / "work/photos/samples"
OUT.mkdir(parents=True, exist_ok=True)
IMAGES = ROOT / "tests/fixtures/dataset/images"
python = json.loads((HERE / "work/python.json").read_text())
manifest = json.loads((ROOT / "tests/fixtures/dataset/dataset_manifest.json").read_text(encoding="utf-8"))["images"]
portraits = []
for image in manifest:
    content = (IMAGES / f"{image['id']}.jpg").read_bytes()
    result = python[hashlib.sha256(content).hexdigest()]
    if image["category"] == "portrait" and result["faceCount"] == 1 and "low_resolution" not in result["flags"]:
        portraits.append((image["id"], content, result))

renders = {}
for name, content, result in portraits[:12]:
    (OUT / f"{name}.jpg").write_bytes(content)
    renders[name] = result["crop"]
    final = render_photo(content, Crop.from_json(result["crop"]), (413, 531), 300, "png")
    (OUT / f"{name}.python.png").write_bytes(final)
(OUT / "renders.json").write_text(json.dumps(renders))

# Upscaled, with sensor-like noise so that the files are as hard to decode as real ones.
source = Image.open(io.BytesIO(portraits[0][1])).convert("RGB")
random = np.random.default_rng(1)
for name, megapixels in {"12mp": 12, "48mp": 48}.items():
    factor = (megapixels * 1e6 / (source.width * source.height)) ** 0.5
    large = np.asarray(source.resize((round(source.width * factor), round(source.height * factor)), Image.Resampling.BICUBIC))
    noise = random.integers(-4, 5, large.shape, dtype=np.int16)
    Image.fromarray(np.clip(large + noise, 0, 255).astype(np.uint8)).save(OUT / f"{name}.jpg", quality=92)

source.convert("CMYK").save(OUT / "cmyk.jpg", quality=92)
source.convert("L").save(OUT / "grey.jpg", quality=92)
source.save(OUT / "webp.webp", quality=90)
source.save(OUT / "png.png")
rgba = source.convert("RGBA")
rgba.putalpha(Image.fromarray(np.tile(np.linspace(0, 255, source.width, dtype=np.uint8), (source.height, 1))))
rgba.save(OUT / "transparent.png")
Image.fromarray(np.asarray(source.convert("L")).astype(np.uint16) * 257).save(OUT / "sixteen-bit.png")
(OUT / "damaged.jpg").write_bytes(portraits[0][1][: len(portraits[0][1]) // 2])
(OUT / "text.jpg").write_bytes(b"not a photo")
print({path.name: f"{path.stat().st_size / 1e6:.1f} MB" for path in OUT.glob("*mp.jpg")})
