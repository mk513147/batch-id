"""Decodes untrusted photos."""

import io
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

# About 200 MB in memory when decoded. Covers 64-megapixel phone cameras.
MAX_PIXELS = 65_000_000
# Enough detail for the face models, whose inputs are at most 256 pixels wide.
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

    @property
    def scale(self) -> float:
        """Original pixels for each working pixel."""
        return self.width / self.pixels.shape[1]


def load_photo(content: bytes) -> Photo:
    """Decode a photo completely, which also proves that the file is not damaged."""
    try:
        with Image.open(io.BytesIO(content), formats=_FORMATS) as image:
            width, height = image.size
            if width * height > MAX_PIXELS:
                raise PhotoRejected("too_many_pixels")
            if image.getexif().get(_ORIENTATION_TAG, 1) in (5, 6, 7, 8):
                width, height = height, width
            # Lets the JPEG decoder skip detail that would be thrown away.
            image.draft("RGB", (WORKING_SIZE, WORKING_SIZE))
            small = _to_rgb_or_rgba(image)
            small.thumbnail((WORKING_SIZE, WORKING_SIZE), Image.Resampling.LANCZOS)
            small = ImageOps.exif_transpose(small)
            if small.mode == "RGBA":
                small = Image.alpha_composite(Image.new("RGBA", small.size, "white"), small)
            return Photo(width, height, np.asarray(small.convert("RGB")))
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError, EOFError) as error:
        raise PhotoRejected("unreadable") from error


def _to_rgb_or_rgba(image: Image.Image) -> Image.Image:
    if image.mode.startswith("I"):
        # 16-bit greyscale PNG. Pillow would clip it to white instead of reducing it to 8 bits.
        grey = Image.fromarray((np.asarray(image) >> 8).astype(np.uint8))
        grey.info = image.info
        image = grey
    has_transparency = "A" in image.getbands() or "transparency" in image.info
    mode = "RGBA" if has_transparency else "RGB"
    # Converting always copies, which would double the memory needed for the largest photos.
    return image if image.mode == mode and "transparency" not in image.info else image.convert(mode)
