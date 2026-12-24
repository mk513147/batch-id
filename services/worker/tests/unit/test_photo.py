import io

import numpy as np
import pytest
from PIL import Image

from batchid_worker.vision import photo as module
from batchid_worker.vision.photo import WORKING_SIZE, PhotoRejected, load_photo

RED, BLUE = (220, 20, 20), (20, 20, 220)


def encode(image: Image.Image, image_format: str = "PNG", **options: object) -> bytes:
    content = io.BytesIO()
    image.save(content, image_format, **options)
    return content.getvalue()


def two_halves(width: int = 60, height: int = 40) -> Image.Image:
    """Red on the left, blue on the right."""
    image = Image.new("RGB", (width, height), RED)
    image.paste(BLUE, (width // 2, 0, width, height))
    return image


@pytest.mark.parametrize(
    ("orientation", "size", "red_corner"),
    [(1, (60, 40), (0, 0)), (3, (60, 40), (0, -1)), (6, (40, 60), (0, 0)), (8, (40, 60), (-1, 0))],
)
def test_applies_exif_orientation(orientation: int, size: tuple[int, int], red_corner: tuple[int, int]) -> None:
    exif = Image.Exif()
    exif[0x0112] = orientation
    photo = load_photo(encode(two_halves(), "JPEG", quality=95, exif=exif))
    assert (photo.width, photo.height) == size
    assert photo.pixels.shape == (size[1], size[0], 3)
    assert np.allclose(photo.pixels[red_corner], RED, atol=12)


def test_reduces_large_photos_but_reports_the_original_size() -> None:
    photo = load_photo(encode(two_halves(4000, 2000), "JPEG"))
    assert (photo.width, photo.height) == (4000, 2000)
    assert photo.pixels.shape == (WORKING_SIZE // 2, WORKING_SIZE, 3)
    assert photo.scale == 4000 / WORKING_SIZE


def test_transparent_areas_become_white() -> None:
    assert (load_photo(encode(Image.new("RGBA", (4, 4), (0, 0, 0, 0)))).pixels == 255).all()
    palette = Image.new("P", (4, 4), 0)
    assert (load_photo(encode(palette, transparency=0)).pixels == 255).all()


@pytest.mark.parametrize("mode", ["L", "CMYK", "RGBA", "P"])
def test_accepts_other_colour_modes(mode: str) -> None:
    image_format = "JPEG" if mode == "CMYK" else "PNG"
    assert load_photo(encode(two_halves().convert(mode), image_format)).pixels.shape == (40, 60, 3)


def test_keeps_the_brightness_of_16_bit_greyscale() -> None:
    grey = Image.fromarray(np.full((8, 8), 0x8000, dtype=np.uint16))
    assert (load_photo(encode(grey)).pixels == 128).all()


def test_refuses_too_many_pixels(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(module, "MAX_PIXELS", 60 * 40 - 1)
    with pytest.raises(PhotoRejected, match="too_many_pixels"):
        load_photo(encode(two_halves()))


@pytest.mark.parametrize(
    "content",
    [
        b"",
        b"\xff\xd8\xff not a photo",
        encode(two_halves(400, 400), "JPEG")[:900],
        encode(Image.effect_noise((200, 200), 90))[:5000],
        encode(two_halves(), "GIF"),
        encode(two_halves(), "TIFF"),
    ],
    ids=["empty", "junk", "cut-off JPEG", "cut-off PNG", "GIF", "TIFF"],
)
def test_refuses_damaged_and_unsupported_files(content: bytes) -> None:
    with pytest.raises(PhotoRejected, match="unreadable"):
        load_photo(content)
