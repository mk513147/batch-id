"""Makes the final photo from the original file."""

import io
import math

import cv2
import numpy as np
from PIL import Image

from .colour import simplify, to_rgb
from .crop import Crop
from .photo import open_photo, orientation_of

JPEG_QUALITY = 95
# Pixels around the crop that resampling needs.
_MARGIN = 4
_UPRIGHT = {
    2: Image.Transpose.FLIP_LEFT_RIGHT,
    3: Image.Transpose.ROTATE_180,
    4: Image.Transpose.FLIP_TOP_BOTTOM,
    5: Image.Transpose.TRANSPOSE,
    6: Image.Transpose.ROTATE_270,
    7: Image.Transpose.TRANSVERSE,
    8: Image.Transpose.ROTATE_90,
}

type Box = tuple[int, int, int, int]


def render_photo(content: bytes, crop: Crop, size: tuple[int, int], dpi: int, image_format: str) -> bytes:
    """Cut the crop out of the original at full resolution, then resize it once to the exact output size."""
    with open_photo(content) as image:
        region, left, top = _upright_region(image, crop)
        rgb, profile = to_rgb(simplify(region))
    cut = _cut(rgb, crop, crop.centre_x - left, crop.centre_y - top)
    result = cut[0].resize(size, Image.Resampling.LANCZOS, box=cut[1])
    # Leaves out everything else the original carried, such as where it was taken.
    result.info = {}
    output = io.BytesIO()
    if image_format == "png":
        result.save(output, "PNG", dpi=(dpi, dpi), icc_profile=profile)
    else:
        result.save(output, "JPEG", quality=JPEG_QUALITY, subsampling=0, dpi=(dpi, dpi), icc_profile=profile)
    return output.getvalue()


def _upright_region(image: Image.Image, crop: Crop) -> tuple[Image.Image, int, int]:
    """The part of the photo around the crop, turned the right way up, and its position in the photo.

    Only this part is turned and converted, which keeps large photos within the memory available.
    """
    orientation = orientation_of(image)
    width, height = image.size if orientation < 5 else image.size[::-1]
    bounds = crop.bounds()
    left, top = (max(0, math.floor(side) - _MARGIN) for side in bounds[:2])
    right, bottom = (min(end, math.ceil(side) + _MARGIN) for side, end in zip(bounds[2:], (width, height), strict=True))
    region = image.crop(_as_stored((left, top, right, bottom), orientation, image.size))
    if orientation in _UPRIGHT:
        region = region.transpose(_UPRIGHT[orientation])
    return region, left, top


def _as_stored(box: Box, orientation: int, size: tuple[int, int]) -> Box:
    """Convert a box in the upright photo to the same area of the photo as it is stored."""
    left, top, right, bottom = box
    width, height = size
    if orientation >= 5:
        left, top, right, bottom = top, left, bottom, right
    if orientation in (2, 3, 7, 8):
        left, right = width - right, width - left
    if orientation in (3, 4, 6, 7):
        top, bottom = height - bottom, height - top
    return left, top, right, bottom


def _cut(
    region: Image.Image, crop: Crop, centre_x: float, centre_y: float
) -> tuple[Image.Image, tuple[float, float, float, float]]:
    """Straighten the crop. Returns an image and the box in it to keep."""
    if crop.angle % 360 == 0:
        # Nothing to straighten, so the pixels are not touched before the final resize.
        left, top = centre_x - crop.width / 2, centre_y - crop.height / 2
        right, bottom = left + crop.width, top + crop.height
        return region, (max(0.0, left), max(0.0, top), min(region.width, right), min(region.height, bottom))
    width, height = max(1, round(crop.width)), max(1, round(crop.height))
    scale_x, scale_y = crop.width / width, crop.height / height
    cos, sin = math.cos(math.radians(crop.angle)), math.sin(math.radians(crop.angle))
    # For each output pixel, where to read in the region. OpenCV counts from pixel centres, not corners.
    turn = np.array([[cos * scale_x, -sin * scale_y], [sin * scale_x, cos * scale_y]])
    offset = np.array([centre_x - 0.5, centre_y - 0.5]) - turn @ [(width - 1) / 2, (height - 1) / 2]
    straight = cv2.warpAffine(
        np.asarray(region),
        np.column_stack([turn, offset]),
        (width, height),
        flags=cv2.INTER_LANCZOS4 | cv2.WARP_INVERSE_MAP,
        borderMode=cv2.BORDER_REPLICATE,
    )
    return Image.fromarray(straight), (0, 0, width, height)
