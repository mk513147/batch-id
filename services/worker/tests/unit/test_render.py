import io
import math

import numpy as np
import pytest
from PIL import Image, ImageCms

from batchid_worker.vision.crop import Crop
from batchid_worker.vision.photo import PhotoRejected, encode_preview, load_photo
from batchid_worker.vision.render import render_photo

WIDTH, HEIGHT = 240, 160
SRGB = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()


def position_map() -> np.ndarray:
    """A photo in which red grows with x and green with y, so colours show where a pixel came from."""
    x, y = np.meshgrid(np.arange(WIDTH), np.arange(HEIGHT))
    return np.dstack([x, y, np.full_like(x, 90)]).astype(np.uint8)


def encode(image: Image.Image, image_format: str = "PNG", **options: object) -> bytes:
    content = io.BytesIO()
    image.save(content, image_format, **options)
    return content.getvalue()


def rendered(content: bytes, crop: Crop, size: tuple[int, int], image_format: str = "png") -> Image.Image:
    result = Image.open(io.BytesIO(render_photo(content, crop, size, 300, image_format)))
    result.load()
    return result


def test_a_crop_at_its_own_size_keeps_every_pixel() -> None:
    pixels = np.random.default_rng(1).integers(0, 255, (HEIGHT, WIDTH, 3), dtype=np.uint8)
    result = rendered(encode(Image.fromarray(pixels)), Crop(100, 60, 80, 100, 0), (80, 100))
    assert (np.asarray(result) == pixels[10:110, 60:140]).all()


@pytest.mark.parametrize("angle", [0, 90, 180, -90, 17, -40])
@pytest.mark.parametrize("orientation", range(1, 9))
def test_shows_the_right_area_for_every_orientation_and_angle(orientation: int, angle: float) -> None:
    # Store the photo the way a phone would, so that applying the orientation gives the upright photo again.
    undo = {
        2: Image.Transpose.FLIP_LEFT_RIGHT, 3: Image.Transpose.ROTATE_180, 4: Image.Transpose.FLIP_TOP_BOTTOM,
        5: Image.Transpose.TRANSPOSE, 6: Image.Transpose.ROTATE_90, 7: Image.Transpose.TRANSVERSE,
        8: Image.Transpose.ROTATE_270,
    }
    upright = Image.fromarray(position_map())
    stored = upright.transpose(undo[orientation]) if orientation in undo else upright
    exif = Image.Exif()
    exif[0x0112] = orientation
    crop = Crop(130, 75, 64, 80, angle)
    result = np.asarray(rendered(encode(stored, exif=exif), crop, (128, 160))).astype(float)
    turn = math.radians(angle)
    for column, row in ((20, 20), (108, 20), (64, 80), (20, 140), (108, 140)):
        across, down = (column + 0.5) / 2 - 32, (row + 0.5) / 2 - 40
        x = 130 + across * math.cos(turn) - down * math.sin(turn) - 0.5
        y = 75 + across * math.sin(turn) + down * math.cos(turn) - 0.5
        assert result[row, column, :2] == pytest.approx((x, y), abs=1.1)


@pytest.mark.parametrize(("image_format", "name"), [("jpeg", "JPEG"), ("png", "PNG")])
def test_has_the_exact_size_resolution_and_colour_profile_but_no_other_metadata(image_format: str, name: str) -> None:
    exif = Image.Exif()
    exif[0x010F] = "Secret Camera"
    content = encode(Image.fromarray(position_map()), "JPEG", exif=exif, icc_profile=SRGB, comment=b"secret place")
    output = render_photo(content, Crop(100, 80, 81.3, 104.5, 3), (413, 531), 300, image_format)
    result = Image.open(io.BytesIO(output))
    assert (result.format, result.size, result.mode) == (name, (413, 531), "RGB")
    assert result.info["dpi"] == pytest.approx((300, 300), abs=0.1)
    assert result.info["icc_profile"] == SRGB
    assert not result.getexif() and b"ecret" not in output


def test_jpeg_keeps_full_colour_detail() -> None:
    result = Image.open(
        io.BytesIO(render_photo(encode(Image.fromarray(position_map())), Crop(60, 60, 60, 60, 0), (60, 60), 300, "jpeg"))
    )
    # One sample for every pixel in each channel: no colour subsampling.
    assert {component[1:3] for component in result.layer} == {(1, 1)}


def test_transparent_areas_become_white_and_greyscale_becomes_rgb() -> None:
    clear = encode(Image.new("RGBA", (50, 50), (0, 0, 0, 0)))
    assert (np.asarray(rendered(clear, Crop(25, 25, 40, 40, 5), (40, 40))) == 255).all()
    grey = encode(Image.new("L", (50, 50), 77))
    assert np.asarray(rendered(grey, Crop(25, 25, 40, 40, 0), (20, 20)))[0, 0].tolist() == [77, 77, 77]


def test_reports_damaged_files() -> None:
    noise = encode(Image.effect_noise((200, 200), 90))
    with pytest.raises(PhotoRejected):
        render_photo(noise[:5000], Crop(100, 100, 50, 50, 0), (50, 50), 300, "png")


def test_previews_are_small_and_keep_the_profile() -> None:
    photo = load_photo(encode(Image.fromarray(position_map()).resize((3000, 2000)), "JPEG", icc_profile=SRGB))
    preview = Image.open(io.BytesIO(encode_preview(photo)))
    assert (preview.format, preview.size, preview.info["icc_profile"]) == ("JPEG", (1280, 853), SRGB)
