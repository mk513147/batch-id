"""Runs the image worker's own accuracy tests on results from a browser.

    record            runs the tests as usual, keeping the photos they use and the worker's results for them
    replay BROWSER    runs the same tests with that browser's results in place of the worker's
"""

import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

ROOT = Path(__file__).parents[2]
WORKER = ROOT / "services/worker"
WORK = ROOT / "test-results/processing"
sys.path[:0] = [str(WORKER / "src"), str(WORKER / "tests"), str(WORKER / "tests/accuracy")]

import test_accuracy as suite  # noqa: E402
from batchid_worker.vision.analysis import Analysis, analyse_photo  # noqa: E402
from batchid_worker.vision.crop import Crop, largest_crop  # noqa: E402
from batchid_worker.vision.faces import Face  # noqa: E402
from batchid_worker.vision.photo import load_photo  # noqa: E402
from batchid_worker.vision.render import render_photo  # noqa: E402
from dataset import load_dataset  # noqa: E402

type Json = dict[str, object]


def crop_json(c: Crop) -> Json:
    return {"centreX": c.centre_x, "centreY": c.centre_y, "width": c.width, "height": c.height, "angle": c.angle}


def to_json(a: Analysis) -> Json:
    face = a.face and {
        "leftEye": a.face.left_eye, "rightEye": a.face.right_eye, "chin": a.face.chin, "box": a.face.box,
        "roll": a.face.roll, "yaw": a.face.yaw, "pitch": a.face.pitch, "confidence": a.face.confidence,
    }  # fmt: skip
    return {"width": a.width, "height": a.height, "crop": crop_json(a.crop), "flags": a.flags,
            "faceCount": a.face_count, "face": face}  # fmt: skip


def from_json(v: dict) -> Analysis:
    f = v["face"]
    face = f and Face(tuple(f["leftEye"]), tuple(f["rightEye"]), tuple(f["chin"]), tuple(f["box"]),
                      f["roll"], f["yaw"], f["pitch"], f["confidence"])  # fmt: skip
    return Analysis(v["width"], v["height"], Crop.from_json(v["crop"]), v["flags"], v["faceCount"], face)


def name_of(content: bytes) -> str:
    return f"{hashlib.sha256(content).hexdigest()}.jpg"


def run_suite() -> int:
    class Loaded:
        """Hands pytest the module changed below instead of a fresh copy."""

        @pytest.hookimpl
        def pytest_pycollect_makemodule(self, module_path: Path, parent: pytest.Collector) -> pytest.Module:
            module = pytest.Module.from_parent(parent, path=module_path)
            module._getobj = lambda: suite
            return module

    # Speed says nothing here: the browser has already done the work.
    arguments = ["-q", "-s", "-p", "no:cacheprovider", "-k", "not speed", "--rootdir", str(WORKER)]
    return pytest.main([*arguments, str(WORKER / "tests/accuracy/test_accuracy.py")], plugins=[Loaded()])


def record() -> int:
    (WORK / "photos/samples").mkdir(parents=True, exist_ok=True)
    photos: dict[str, Json] = {}
    analyse = suite.analyse

    def analyse_and_keep(content: bytes) -> Analysis:
        name = name_of(content)
        (WORK / "photos" / name).write_bytes(content)
        result = analyse(content)
        photos[name] = to_json(result)
        return result

    suite.analyse = analyse_and_keep
    if code := run_suite():
        return code
    for photo in load_dataset():
        photos[name_of(photo.read())]["id"] = photo.id
    expected = {"photos": photos, "areas": record_areas(), "finals": record_finals()}
    make_samples()
    # Last, because its presence means that everything is ready.
    (WORK / "python.json").write_text(json.dumps(expected))
    return 0


def record_areas() -> list[Json]:
    """Photos of several people, looking only around the second largest face."""
    areas = []
    for photo, whole in suite.of("several_faces"):
        content = photo.read()
        loaded = load_photo(content)
        faces = suite.FINDER.find(loaded.pixels)
        if len(faces) < 2:
            continue
        left, top, right, bottom = (side * loaded.scale for side in faces[1].box)
        start = largest_crop((whole.width, whole.height), suite.PRESET)
        height = min(start.height, 2 * (bottom - top))
        width = height * suite.PRESET.width / suite.PRESET.height
        x = min(max((left + right) / 2, width / 2), whole.width - width / 2)
        y = min(max((top + bottom) / 2, height / 2), whole.height - height / 2)
        area = Crop(x, y, width, height, 0.0)
        result = analyse_photo(loaded, suite.PRESET, suite.FINDER, area)
        areas.append({"file": name_of(content), "area": crop_json(area), "result": to_json(result)})
    return areas


def clear_photos() -> list[tuple[bytes, Analysis]]:
    return [(p.read(), a) for p, a in suite.of("portrait") if a.face_count == 1 and "low_resolution" not in a.flags][:12]


def record_finals() -> list[Json]:
    finals = []
    for content, analysis in clear_photos():
        name = f"samples/{hashlib.sha256(content).hexdigest()}.png"
        final = render_photo(content, analysis.crop, (suite.PRESET.width, suite.PRESET.height), 300, "png")
        # The browser converts colours to sRGB. Without the profile, it compares the stored values.
        Image.open(io.BytesIO(final)).save(WORK / "photos" / name, icc_profile=None)
        finals.append({"file": name_of(content), "crop": crop_json(analysis.crop), "final": name})
    return finals


def make_samples() -> None:
    folder = WORK / "photos/samples"
    originals = [content for content, _ in clear_photos()]
    source = Image.open(io.BytesIO(originals[0])).convert("RGB")
    source.save(folder / "png.png")
    source.save(folder / "webp.webp", quality=90)
    source.convert("L").save(folder / "grey.jpg", quality=92)
    source.convert("CMYK").save(folder / "cmyk.jpg", quality=92)
    clear = source.convert("RGBA")
    clear.putalpha(Image.fromarray(np.tile(np.linspace(60, 255, source.width, dtype=np.uint8), (source.height, 1))))
    clear.save(folder / "transparent.png")
    Image.new("RGBA", (400, 400), (200, 0, 0, 0)).save(folder / "clear.png")
    Image.fromarray(np.asarray(source.convert("L")).astype(np.uint16) * 257).save(folder / "sixteen-bit.png")
    # Stored sideways with a note to turn it back, as phones do.
    exif = Image.Exif()
    exif[0x0112] = 6
    source.transpose(Image.Transpose.ROTATE_90).save(folder / "sideways.jpg", quality=95, exif=exif)
    (folder / "damaged.jpg").write_bytes(originals[0][: len(originals[0]) // 2])
    (folder / "text.jpg").write_bytes(b"not a photo")
    # Claims to have 10 gigapixels.
    huge = bytearray((folder / "png.png").read_bytes())
    huge[16:24] = (100_000).to_bytes(4, "big") * 2
    (folder / "huge.png").write_bytes(huge)
    with zipfile.ZipFile(folder / "photos.zip", "w", zipfile.ZIP_DEFLATED) as archive:
        for number, content in enumerate(originals[:3]):
            archive.writestr(f"class/{number}.jpg", content)
        archive.writestr("class/notes.txt", "not a photo")
    factor = (48.5e6 / (source.width * source.height)) ** 0.5
    size = round(source.width * factor), round(source.height * factor)
    source.resize(size, Image.Resampling.BICUBIC).save(folder / "48mp.jpg", quality=90)


def replay(browser: str) -> int:
    results = json.loads((WORK / f"{browser}.json").read_text())
    suite.analyse = lambda content: from_json(results[name_of(content)])
    return run_suite()


sys.exit(record() if sys.argv[1] == "record" else replay(sys.argv[2]))
