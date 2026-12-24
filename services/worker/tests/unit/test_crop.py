import json
import math
from pathlib import Path

import pytest

from batchid_worker.vision.crop import Preset, _fit, crop_around_head, largest_crop, rotation_for

PRESET = Preset(width=400, height=500, eye_line=0.4, head_height=0.5)
PHOTO = (2000, 2000)


def test_places_eyes_and_head_as_asked() -> None:
    crop, has_room = crop_around_head(PHOTO, PRESET, (900, 800), 300, 0)
    assert has_room
    assert (crop.height, crop.width) == (600, 480)
    assert crop.centre_x == 900
    assert 800 - (crop.centre_y - crop.height / 2) == pytest.approx(0.4 * crop.height)


@pytest.mark.parametrize("angle", [-90, -12, 30, 90, 180])
def test_places_eyes_in_a_turned_crop(angle: float) -> None:
    crop, has_room = crop_around_head(PHOTO, PRESET, (1000, 1000), 300, angle)
    assert has_room
    turn = math.radians(angle)
    x, y = 1000 - crop.centre_x, 1000 - crop.centre_y
    assert x * math.cos(turn) + y * math.sin(turn) == pytest.approx(0, abs=1e-6)
    assert (y * math.cos(turn) - x * math.sin(turn)) / crop.height + 0.5 == pytest.approx(0.4)


@pytest.mark.parametrize("angle", [0, 17, -90])
@pytest.mark.parametrize("eyes", [(10, 10), (1990, 1000), (1000, 1495)])
@pytest.mark.parametrize("head", [100, 900, 5000])
def test_never_leaves_the_photo_and_keeps_its_shape(angle: float, eyes: tuple[float, float], head: float) -> None:
    crop, has_room = crop_around_head((2000, 1500), PRESET, eyes, head, angle)
    assert not has_room
    assert crop.width / crop.height == pytest.approx(0.8)
    turn = math.radians(angle)
    for across, down in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
        x, y = across * crop.width / 2, down * crop.height / 2
        assert -1e-6 <= crop.centre_x + x * math.cos(turn) - y * math.sin(turn) <= 2000 + 1e-6
        assert -1e-6 <= crop.centre_y + x * math.sin(turn) + y * math.cos(turn) <= 1500 + 1e-6


def test_uses_as_much_as_possible_without_a_face() -> None:
    crop = largest_crop((1000, 3000), PRESET)
    assert (crop.width, crop.height, crop.centre_x, crop.centre_y, crop.angle) == (1000, 1250, 500, 1500, 0)


def test_ignores_tilts_too_small_to_see() -> None:
    assert [rotation_for(roll) for roll in (0.9, -0.9, 5.0, -90.0)] == [0, 0, 5, -90]


def test_follows_the_same_rules_as_the_editor() -> None:
    """The browser and API use fitCrop in packages/contracts, which is tested with the same cases."""
    cases = json.loads((Path(__file__).parents[4] / "tests/fixtures/crop-cases.json").read_text(encoding="utf-8"))
    assert len(cases) == 30
    for case in cases:
        photo, output, crop = case["photo"], case["output"], case["crop"]
        preset = Preset(output["width"], output["height"], 0.4, 0.5)
        centre = (crop["centreX"], crop["centreY"])
        fitted = _fit((photo["width"], photo["height"]), preset, centre, crop["height"], crop["angle"])
        assert fitted.to_json() == pytest.approx(case["expected"], abs=0.006)
