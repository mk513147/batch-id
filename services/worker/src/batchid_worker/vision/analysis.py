"""Analyses one photo: finds the face, proposes a crop and lists what a person should check."""

import math
from dataclasses import dataclass, replace

import cv2
import numpy as np

from .crop import Crop, Preset, crop_around_head, largest_crop, rotation_for
from .faces import Face, FaceFinder
from .photo import Photo, Pixels

# Thresholds were chosen with the test photos. See docs/TESTING.md.
MIN_CONFIDENCE = 0.6
MAX_ROLL = 20
MAX_YAW = 30
MIN_SHARPNESS = 0.03
# Distance from the eyes to the crown, compared with the distance from the eyes to the chin.
_EYES_TO_CROWN = 1.1
_SHARPNESS_SIZE = 128


@dataclass(frozen=True)
class Analysis:
    width: int
    height: int
    # Every photo gets a crop to start editing from, even without a face.
    crop: Crop
    # Values of app.images.quality_flags.
    flags: list[str]
    face_count: int
    # The largest face, in pixels of the upright original.
    face: Face | None


def analyse_photo(photo: Photo, preset: Preset, finder: FaceFinder, area: Crop | None = None) -> Analysis:
    """Given an area, chosen by the user, look only there and use the face nearest to its centre."""
    size = (photo.width, photo.height)
    faces = _faces_in(photo, area, finder)[:1] if area else finder.find(photo.pixels)
    flags = []
    face = None
    if not faces:
        flags.append("no_face")
        crop = area or largest_crop(size, preset)
    else:
        if len(faces) > 1:
            flags.append("multiple_faces")
        if _sharpness(photo.pixels, faces[0]) < MIN_SHARPNESS:
            flags.append("blurry")
        face = _in_original(photo, faces[0])
        confident = face.confidence >= MIN_CONFIDENCE
        if not confident:
            flags.append("low_confidence")
        if abs(face.roll) > MAX_ROLL:
            flags.append("excessive_tilt")
        if abs(face.yaw) > MAX_YAW:
            flags.append("turned_away")
        eyes = ((face.left_eye[0] + face.right_eye[0]) / 2, (face.left_eye[1] + face.right_eye[1]) / 2)
        head_height = math.dist(eyes, face.chin) * (1 + _EYES_TO_CROWN)
        # A photo is never turned on the strength of an uncertain detection.
        angle = rotation_for(face.roll) if confident else 0.0
        crop, has_room = crop_around_head(size, preset, eyes, head_height, angle)
        if not has_room:
            flags.append("tight_framing")
    if round(crop.height) < preset.height:
        flags.append("low_resolution")
    return Analysis(*size, crop, flags, len(faces), face)


def _faces_in(photo: Photo, area: Crop, finder: FaceFinder) -> list[Face]:
    height, width = photo.pixels.shape[:2]
    left, top, right, bottom = (side / photo.scale for side in area.bounds())
    left, top = max(0, math.floor(left)), max(0, math.floor(top))
    part = photo.pixels[top : min(height, math.ceil(bottom)), left : min(width, math.ceil(right))]

    def in_photo(face: Face) -> Face:
        return replace(
            face,
            left_eye=(face.left_eye[0] + left, face.left_eye[1] + top),
            right_eye=(face.right_eye[0] + left, face.right_eye[1] + top),
            chin=(face.chin[0] + left, face.chin[1] + top),
            box=(face.box[0] + left, face.box[1] + top, face.box[2] + left, face.box[3] + top),
        )

    centre = (area.centre_x / photo.scale, area.centre_y / photo.scale)
    faces = [in_photo(face) for face in finder.find(np.ascontiguousarray(part))]
    return sorted(faces, key=lambda f: math.dist(centre, ((f.box[0] + f.box[2]) / 2, (f.box[1] + f.box[3]) / 2)))


def _in_original(photo: Photo, face: Face) -> Face:
    def scaled(values: tuple[float, ...]) -> tuple[float, ...]:
        return tuple(value * photo.scale for value in values)

    return replace(
        face,
        left_eye=scaled(face.left_eye),
        right_eye=scaled(face.right_eye),
        chin=scaled(face.chin),
        box=scaled(face.box),
    )


def _sharpness(pixels: Pixels, face: Face) -> float:
    """Strength of fine detail in the face, whatever its size, brightness and contrast."""
    left, top, right, bottom = face.box
    scale = face.size / _SHARPNESS_SIZE
    offset_x = (left + right - face.size) / 2
    offset_y = (top + bottom - face.size) / 2
    to_image = np.array([[scale, 0, offset_x], [0, scale, offset_y]])
    smoothed = cv2.blur(pixels, (max(1, round(scale)),) * 2)
    view = cv2.warpAffine(
        smoothed,
        to_image,
        (_SHARPNESS_SIZE, _SHARPNESS_SIZE),
        flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
        borderMode=cv2.BORDER_REPLICATE,
    )
    grey = cv2.cvtColor(view, cv2.COLOR_RGB2GRAY).astype(np.float32)
    # The constant keeps flat, noisy areas from looking sharp.
    return float(cv2.Laplacian(grey, cv2.CV_32F).var() / (grey.var() + 25))
