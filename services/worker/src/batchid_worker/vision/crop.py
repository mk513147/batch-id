"""Works out which part of a photo to keep. Positions are in pixels of the upright original."""

import math
from dataclasses import dataclass

# Smaller tilts are not visible, and turning a photo always costs a little sharpness.
_MIN_ROTATION = 1.0
# The space that presets leave above the crown. A crop moved further than this can cut the head.
_TOLERANCE = 0.07


@dataclass(frozen=True)
class Preset:
    """Output size in pixels, and positions as fractions of the output height."""

    width: int
    height: int
    # From the top of the photo to the eyes.
    eye_line: float
    # From chin to crown.
    head_height: float


@dataclass(frozen=True)
class Crop:
    """A rectangle around a centre, turned clockwise by `angle` degrees. It never leaves the photo."""

    centre_x: float
    centre_y: float
    width: float
    height: float
    angle: float


def rotation_for(roll: float) -> float:
    return roll if abs(roll) >= _MIN_ROTATION else 0.0


def crop_around_head(
    photo_size: tuple[int, int], preset: Preset, eyes: tuple[float, float], head_height: float, angle: float
) -> tuple[Crop, bool]:
    """Place the eyes and head as the preset asks. False if the photo has too little room around the head."""
    height = head_height / preset.head_height
    below_eyes = (0.5 - preset.eye_line) * height
    turn = math.radians(angle)
    centre = (eyes[0] - math.sin(turn) * below_eyes, eyes[1] + math.cos(turn) * below_eyes)
    crop = _fit(photo_size, preset, centre, height, angle)
    moved = math.dist(centre, (crop.centre_x, crop.centre_y))
    return crop, max(moved, height - crop.height) <= _TOLERANCE * height


def largest_crop(photo_size: tuple[int, int], preset: Preset) -> Crop:
    """A starting point for photos in which no face was found."""
    return _fit(photo_size, preset, (photo_size[0] / 2, photo_size[1] / 2), math.inf, 0.0)


def _fit(
    photo_size: tuple[int, int], preset: Preset, centre: tuple[float, float], height: float, angle: float
) -> Crop:
    """Shrink the crop if it is larger than the photo, then move it inside."""
    aspect = preset.width / preset.height
    cos, sin = abs(math.cos(math.radians(angle))), abs(math.sin(math.radians(angle)))
    # Size of the upright box around the turned crop, for a crop one pixel high.
    box = (aspect * cos + sin, aspect * sin + cos)
    height = min(height, photo_size[0] / box[0], photo_size[1] / box[1])
    x, y = (
        min(max(position, side * height / 2), size - side * height / 2)
        for position, side, size in zip(centre, box, photo_size, strict=True)
    )
    return Crop(x, y, height * aspect, height, angle)
