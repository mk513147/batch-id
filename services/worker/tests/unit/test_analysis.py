"""Decisions made from the detected faces. Accuracy on real photos is measured in tests/accuracy."""

import io
from dataclasses import replace

import numpy as np
import pytest
from PIL import Image

from batchid_worker.vision.analysis import Analysis, analyse_photo
from batchid_worker.vision.crop import Crop, Preset
from batchid_worker.vision.faces import Face
from batchid_worker.vision.photo import load_photo

PRESET = Preset(width=200, height=250, eye_line=0.4, head_height=0.5)
FACE = Face(
    left_eye=(470, 480), right_eye=(530, 480), chin=(500, 550), box=(440, 430, 560, 550),
    roll=0, yaw=0, pitch=0, confidence=0.9,
)


class Finder:
    def __init__(self, *faces: Face) -> None:
        self.faces = list(faces)

    def find(self, _: np.ndarray) -> list[Face]:
        return self.faces


def noise(size: int = 1000) -> bytes:
    pixels = np.random.default_rng(1).integers(0, 255, (size, size, 3), dtype=np.uint8)
    content = io.BytesIO()
    Image.fromarray(pixels).save(content, "PNG")
    return content.getvalue()


SHARP = noise()


def analyse(*faces: Face, content: bytes = SHARP) -> Analysis:
    return analyse_photo(load_photo(content), PRESET, Finder(*faces))


def test_a_good_photo_has_no_flags() -> None:
    result = analyse(FACE)
    assert result.flags == []
    # Eyes to chin is 70, so chin to crown is estimated at 147, half of the output height.
    assert result.crop.height == pytest.approx(294)


@pytest.mark.parametrize(
    ("face", "flag"),
    [
        (replace(FACE, confidence=0.59), "low_confidence"),
        (replace(FACE, roll=-21), "excessive_tilt"),
        (replace(FACE, yaw=31), "turned_away"),
        (replace(FACE, left_eye=(10, 480), right_eye=(70, 480), chin=(40, 550)), "tight_framing"),
        (replace(FACE, chin=(500, 510)), "low_resolution"),
    ],
)
def test_flags_what_a_person_should_check(face: Face, flag: str) -> None:
    assert analyse(face).flags == [flag]


def test_corrects_tilt_only_when_the_detection_is_certain() -> None:
    assert analyse(replace(FACE, roll=12)).crop.angle == 12
    assert analyse(replace(FACE, roll=12, confidence=0.4)).crop.angle == 0


def test_flags_a_smooth_face_as_blurry() -> None:
    content = io.BytesIO()
    Image.linear_gradient("L").resize((1000, 1000)).save(content, "PNG")
    assert analyse(FACE, content=content.getvalue()).flags == ["blurry"]


def test_offers_a_crop_even_without_a_face() -> None:
    result = analyse()
    assert (result.flags, result.face, result.crop.height) == (["no_face"], None, 1000)


def test_uses_the_largest_of_several_faces() -> None:
    result = analyse(FACE, replace(FACE, box=(0, 0, 50, 50)))
    assert result.flags == ["multiple_faces"]
    assert (result.face_count, result.face) == (2, FACE)


def test_positions_refer_to_the_original_photo() -> None:
    # Reduced from 2560 to 1280 pixels for analysis, so positions are doubled.
    result = analyse(FACE, content=noise(2560))
    assert result.face and result.face.chin == (1000, 1100)
    assert result.crop.height == pytest.approx(588)


def test_looks_only_inside_an_area_chosen_by_the_user() -> None:
    seen = []

    class Recorder(Finder):
        def find(self, pixels: np.ndarray) -> list[Face]:
            seen.append(pixels.shape)
            return self.faces

    photo = load_photo(noise(2560))
    area = Crop(centre_x=1200, centre_y=1200, width=800, height=1000, angle=0)
    near = replace(FACE, left_eye=(170, 230), right_eye=(230, 230), chin=(200, 300), box=(140, 180, 260, 300))
    corner = replace(FACE, box=(0, 0, 200, 200))
    result = analyse_photo(photo, PRESET, Recorder(corner, near), area)
    assert seen == [(500, 400, 3)]
    # The area starts at (400, 350) in the reduced photo, which is half the original's size.
    assert result.face and result.face.chin == (1200, 1300)
    assert result.flags == []
    assert analyse_photo(photo, PRESET, Recorder(), area).crop == area
