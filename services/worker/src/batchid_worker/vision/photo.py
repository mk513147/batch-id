"""Decodes untrusted photos."""

import io
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from .colour import simplify, to_rgb

# About 200 MB in memory when decoded. Covers 64-megapixel phone cameras.
MAX_PIXELS = 65_000_000
# Enough detail for the face models, whose inputs are at most 256 pixels wide, and for previews.
WORKING_SIZE = 1280
_FORMATS = ("JPEG", "PNG", "WEBP")
_ORIENTATION_TAG = 0x0112

type Pixels = np.ndarray


class PhotoRejected(Exception):
    """The file cannot be processed. `reason` is stored in app.images.error_code."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class Photo:
    # Size of the original once turned the right way up according to its EXIF orientation.
    width: int
    height: int
    # RGB, turned the right way up, and reduced to at most WORKING_SIZE.
    pixels: Pixels
    icc_profile: bytes | None = None

    @property
    def scale(self) -> float:
        """Original pixels for each working pixel."""
        return self.width / self.pixels.shape[1]


@contextmanager
def open_photo(content: bytes) -> Iterator[Image.Image]:
    """Open an untrusted photo without decoding it yet. Damage found while decoding also raises PhotoRejected."""
    try:
        with Image.open(io.BytesIO(content), formats=_FORMATS) as image:
            if image.width * image.height > MAX_PIXELS:
                raise PhotoRejected("too_many_pixels")
            yield image
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError, EOFError) as error:
        raise PhotoRejected("unreadable") from error


def orientation_of(image: Image.Image) -> int:
    """The EXIF orientation, from 1 to 8."""
    orientation = image.getexif().get(_ORIENTATION_TAG, 1)
    return orientation if orientation in range(1, 9) else 1


def load_photo(content: bytes) -> Photo:
    """Decode a photo completely, which also proves that the file is not damaged."""
    with open_photo(content) as image:
        width, height = image.size
        if orientation_of(image) >= 5:
            width, height = height, width
        # Lets the JPEG decoder skip detail that would be thrown away.
        image.draft(None, (WORKING_SIZE, WORKING_SIZE))
        small = simplify(image)
        small.thumbnail((WORKING_SIZE, WORKING_SIZE), Image.Resampling.LANCZOS)
        rgb, profile = to_rgb(ImageOps.exif_transpose(small))
        return Photo(width, height, np.asarray(rgb), profile)


def encode_preview(photo: Photo) -> bytes:
    """A small JPEG for the browser. Never used to make the final photo."""
    content = io.BytesIO()
    Image.fromarray(photo.pixels).save(content, "JPEG", quality=85, icc_profile=photo.icc_profile)
    return content.getvalue()
