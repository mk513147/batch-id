"""Runs the image worker's own accuracy tests on results from the browser.

    record   runs the tests as usual, keeping every photo they use and Python's result for it
    replay   runs the same tests with the browser's results in place of Python's
"""

import hashlib
import json
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).parents[1]
WORKER = HERE.parents[1] / "services/worker"
WORK = HERE / "work"
sys.path[:0] = [str(WORKER / "src"), str(WORKER / "tests"), str(WORKER / "tests/accuracy")]

import test_accuracy as suite  # noqa: E402
from batchid_worker.vision.analysis import Analysis  # noqa: E402
from batchid_worker.vision.crop import Crop  # noqa: E402
from batchid_worker.vision.faces import Face  # noqa: E402

mode, browser = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "chrome")
recorded: dict[str, object] = {}
analyse = suite.analyse


def to_json(a: Analysis) -> dict[str, object]:
    face = a.face and {
        "leftEye": a.face.left_eye, "rightEye": a.face.right_eye, "chin": a.face.chin, "box": a.face.box,
        "roll": a.face.roll, "yaw": a.face.yaw, "pitch": a.face.pitch, "confidence": a.face.confidence,
    }
    c = a.crop
    crop = {"centreX": c.centre_x, "centreY": c.centre_y, "width": c.width, "height": c.height, "angle": c.angle}
    return {"width": a.width, "height": a.height, "crop": crop, "flags": a.flags, "faceCount": a.face_count, "face": face}


def from_json(v: dict) -> Analysis:
    f = v["face"]
    face = f and Face(tuple(f["leftEye"]), tuple(f["rightEye"]), tuple(f["chin"]), tuple(f["box"]),
                      f["roll"], f["yaw"], f["pitch"], f["confidence"])
    return Analysis(v["width"], v["height"], Crop.from_json(v["crop"]), v["flags"], v["faceCount"], face)


def record(content: bytes) -> Analysis:
    name = hashlib.sha256(content).hexdigest()
    (WORK / "photos" / f"{name}.jpg").write_bytes(content)
    result = analyse(content)
    recorded[name] = to_json(result)
    return result


if mode == "record":
    (WORK / "photos").mkdir(parents=True, exist_ok=True)
    suite.analyse = record
else:
    replies = json.loads((WORK / f"{browser}.json").read_text())
    suite.analyse = lambda content: from_json(replies[hashlib.sha256(content).hexdigest()])


class Loaded:
    """Hands pytest the module changed above instead of a fresh copy."""

    @pytest.hookimpl
    def pytest_pycollect_makemodule(self, module_path, parent):
        module = pytest.Module.from_parent(parent, path=module_path)
        module._getobj = lambda: suite
        return module


# Speed is measured in the browser itself.
code = pytest.main(["-q", "-s", "-p", "no:cacheprovider", "-k", "not speed", "--rootdir", str(WORKER),
                    str(WORKER / "tests/accuracy/test_accuracy.py")], plugins=[Loaded()])
if mode == "record":
    (WORK / "python.json").write_text(json.dumps(recorded))
    print(f"kept {len(recorded)} photos")
sys.exit(code)
