"""Measures the face models on real photos. Limits are set a little below the results in docs/TESTING.md."""

import io
import math
import time
from collections import Counter
from collections.abc import Callable
from functools import cache

import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

from batchid_worker.vision.analysis import Analysis, analyse_photo
from batchid_worker.vision.crop import Crop, Preset
from batchid_worker.vision.faces import FaceFinder
from batchid_worker.vision.photo import load_photo
from dataset import SamplePhoto, load_dataset

PRESET = Preset(width=413, height=531, eye_line=0.46, head_height=0.74)
FINDER = FaceFinder()


def analyse(content: bytes) -> Analysis:
    return analyse_photo(load_photo(content), PRESET, FINDER)


@cache
def results() -> list[tuple[SamplePhoto, Analysis, float]]:
    measured = []
    for photo in load_dataset():
        content = photo.read()
        started = time.perf_counter()
        analysis = analyse(content)
        measured.append((photo, analysis, time.perf_counter() - started))
    return measured


def of(category: str) -> list[tuple[SamplePhoto, Analysis]]:
    return [(photo, analysis) for photo, analysis, _ in results() if photo.category == category]


def found(category: str) -> int:
    return sum(analysis.face_count > 0 for _, analysis in of(category))


def report(name: str, value: object) -> None:
    print(f"\n  {name}: {value}")


def percentiles(values: list[float]) -> str:
    middle, high = np.percentile(values, [50, 90])
    return f"median {middle:.1f}, 90% below {high:.1f}, worst {max(values):.1f} ({len(values)} photos)"


def eye_error(analysis: Analysis, eyes: list[tuple[float, float]]) -> float:
    """Largest eye position error, as a percentage of the distance between the eyes."""
    assert analysis.face
    measured = sorted([analysis.face.left_eye, analysis.face.right_eye])
    return max(math.dist(*pair) for pair in zip(measured, eyes, strict=True)) / math.dist(*eyes) * 100


def in_output(crop: Crop, point: tuple[float, float]) -> tuple[float, float]:
    """Where a point of the photo ends up, as fractions of the output height from its top-left corner."""
    turn = math.radians(crop.angle)
    x, y = point[0] - crop.centre_x, point[1] - crop.centre_y
    across = x * math.cos(turn) + y * math.sin(turn)
    down = y * math.cos(turn) - x * math.sin(turn)
    return (across + crop.width / 2) / crop.height, down / crop.height + 0.5


def clear_portraits() -> list[tuple[SamplePhoto, Analysis]]:
    """Portraits the worker did not doubt. Small mistakes in these would reach the user unannounced."""
    doubts = {"no_face", "multiple_faces", "low_confidence", "turned_away", "blurry"}
    return [(photo, analysis) for photo, analysis in of("portrait") if not doubts & set(analysis.flags)]


def test_finds_faces_in_portraits_and_small_faces() -> None:
    report("faces found in portraits", f"{found('portrait')} of {len(of('portrait'))}")
    report("small faces found", f"{found('small_face')} of {len(of('small_face'))}")
    report("sideways faces found", f"{found('sideways')} of {len(of('sideways'))}")
    assert found("portrait") >= 57
    assert found("small_face") >= 12
    assert found("sideways") >= 5


def test_never_finds_a_face_where_there_is_none() -> None:
    wrong = found("no_face")
    report("photos without people in which a face was reported", f"{wrong} of {len(of('no_face'))}")
    assert wrong == 0
    assert all(analysis.flags[0] == "no_face" for _, analysis in of("no_face"))


def test_flags_partial_faces_and_several_faces() -> None:
    partial = sum(bool(analysis.flags) for _, analysis in of("cut_off"))
    several = sum("multiple_faces" in analysis.flags for _, analysis in of("several_faces"))
    portraits = sum("multiple_faces" in analysis.flags for _, analysis in of("portrait"))
    report("partial faces sent for review", f"{partial} of {len(of('cut_off'))}")
    report("photos of several people flagged as such", f"{several} of {len(of('several_faces'))}")
    report("portraits wrongly flagged as several people", f"{portraits} of {len(of('portrait'))}")
    assert partial >= 8
    assert several >= 9
    assert portraits <= 2


def test_places_eyes_accurately() -> None:
    every, unflagged = [], []
    # Sideways photos have their eyes above one another. The levelling test covers them.
    for photo, analysis in [*of("portrait"), *of("small_face")]:
        eyes = photo.eyes(analysis.width, analysis.height)
        if analysis.face_count == 1 and len(eyes) == 2:
            every.append(eye_error(analysis, eyes))
            if not {"low_confidence", "turned_away", "excessive_tilt"} & set(analysis.flags):
                unflagged.append(every[-1])
    report("eye position error, % of the distance between the eyes", percentiles(every))
    report("the same without photos flagged for review", percentiles(unflagged))
    assert np.median(unflagged) < 8
    assert np.percentile(unflagged, 90) < 16


def test_crops_level_the_eyes_and_put_them_on_the_eye_line() -> None:
    tilt_before, tilt_after, height_errors, centre_errors = [], [], [], []
    for photo, analysis in [*clear_portraits(), *of("sideways")]:
        eyes = photo.eyes(analysis.width, analysis.height)
        if len(eyes) != 2 or not analysis.face:
            continue
        if photo.category == "sideways":
            top_first = analysis.face.left_eye[1] < analysis.face.right_eye[1]
            eyes.sort(key=lambda eye: eye[1], reverse=not top_first)
        left, right = (in_output(analysis.crop, eye) for eye in eyes)
        tilt_before.append(abs(math.degrees(math.atan2(eyes[1][1] - eyes[0][1], eyes[1][0] - eyes[0][0]))))
        tilt_after.append(abs(math.degrees(math.atan2(right[1] - left[1], right[0] - left[0]))))
        if "tight_framing" not in analysis.flags:
            height_errors.append(abs((left[1] + right[1]) / 2 - PRESET.eye_line) * 100)
            centre_errors.append(abs((left[0] + right[0]) / 2 - PRESET.width / PRESET.height / 2) * 100)
    report("eye tilt before cropping, degrees", percentiles(tilt_before))
    report("eye tilt after cropping, degrees", percentiles(tilt_after))
    report("distance from the eye line, % of the output height", percentiles(height_errors))
    report("distance from the centre, % of the output height", percentiles(centre_errors))
    assert np.median(tilt_after) < 2.5
    assert np.percentile(tilt_after, 90) < 6
    assert np.percentile(height_errors, 90) < 7
    assert np.percentile(centre_errors, 90) < 7


def test_crops_stay_inside_the_photo_and_contain_the_face() -> None:
    for _, analysis, _ in results():
        crop, turn = analysis.crop, math.radians(analysis.crop.angle)
        for across, down in ((-0.5, -0.5), (0.5, -0.5), (-0.5, 0.5), (0.5, 0.5)):
            x, y = across * crop.width, down * crop.height
            assert -1 <= crop.centre_x + x * math.cos(turn) - y * math.sin(turn) <= analysis.width + 1
            assert -1 <= crop.centre_y + x * math.sin(turn) + y * math.cos(turn) <= analysis.height + 1
    whole = []
    for photo, analysis in clear_portraits():
        if "tight_framing" in analysis.flags:
            continue
        left, top, right, bottom = photo.boxes["face"][0]
        middle = (left + right) / 2 * analysis.width
        ends = [in_output(analysis.crop, (middle, side * analysis.height))[1] for side in (top, bottom)]
        whole.append(ends[0] >= 0 and ends[1] <= 1)
    report("faces kept whole, forehead to chin", f"{sum(whole)} of {len(whole)}")
    assert sum(whole) >= len(whole) * 0.9


type Change = Callable[[Image.Image], Image.Image]


def changed(photo: SamplePhoto, change: Change, **options: object) -> Analysis:
    image = change(Image.open(io.BytesIO(photo.read())).convert("RGB"))
    content = io.BytesIO()
    image.save(content, "JPEG", quality=95, **options)
    return analyse(content.getvalue())


def sample() -> list[tuple[SamplePhoto, Analysis]]:
    return clear_portraits()[:12]


def test_measures_known_rotations() -> None:
    every: list[float] = []
    for degrees in (-15, 10, 45, 90, 180):
        errors = []
        for photo, before in sample():
            after = changed(photo, lambda image, d=degrees: image.rotate(-d, Image.Resampling.BICUBIC, expand=True))
            assert before.face
            if after.face:
                errors.append(abs((after.face.roll - before.face.roll - degrees + 180) % 360 - 180))
        report(f"turned by {degrees} degrees", f"found {len(errors)} of 12, angle error {percentiles(errors)}")
        assert len(errors) >= 11
        every += errors
    assert np.percentile(every, 90) < 4


def test_handles_blur_lighting_and_low_resolution() -> None:
    changes: dict[str, Change] = {
        "blurred by 1% of the shorter side": lambda image: image.filter(ImageFilter.GaussianBlur(min(image.size) / 100)),
        "darkened to a quarter": lambda image: ImageEnhance.Brightness(image).enhance(0.25),
        "overexposed": lambda image: ImageEnhance.Brightness(image).enhance(1.6),
        "reduced to a quarter": lambda image: image.resize((image.width // 4, image.height // 4), Image.Resampling.LANCZOS),
    }
    blurred, dark, bright, small = (
        Counter(flag for photo, _ in sample() for flag in changed(photo, change).flags) for change in changes.values()
    )
    for name, flags in zip(changes, (blurred, dark, bright, small), strict=True):
        report(f"flags on 12 portraits {name}", dict(flags))
    assert blurred["blurry"] + blurred["no_face"] >= 11
    assert max(dark["no_face"], bright["no_face"], small["no_face"]) <= 1
    assert max(dark["blurry"], bright["blurry"]) <= 2
    assert small["low_resolution"] == 12


def test_exif_orientation_gives_the_same_crop() -> None:
    photo, before = sample()[0]
    # Stored sideways with a note to turn it back, as phones do.
    exif = Image.Exif()
    exif[0x0112] = 6
    after = changed(photo, lambda image: image.transpose(Image.Transpose.ROTATE_90), exif=exif)
    assert (after.width, after.height) == (before.width, before.height)
    for name in ("centre_x", "centre_y", "width"):
        assert abs(getattr(after.crop, name) - getattr(before.crop, name)) < before.crop.width * 0.03
    assert abs(after.crop.angle - before.crop.angle) < 1.5


def test_speed() -> None:
    times = [seconds * 1000 for _, _, seconds in results()]
    report("time per photo, milliseconds", percentiles(times))
    assert np.median(times) < 2000
