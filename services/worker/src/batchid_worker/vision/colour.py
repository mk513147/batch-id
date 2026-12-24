"""Converts any supported photo to RGB while keeping its colours."""

import io

import numpy as np
from PIL import Image, ImageCms


def simplify(image: Image.Image) -> Image.Image:
    """Replace the modes that Pillow cannot resize well: palettes and 16-bit greyscale."""
    if image.mode.startswith("I"):
        # Pillow would clip 16-bit values to white instead of reducing them to 8 bits.
        grey = Image.fromarray((np.asarray(image) >> 8).astype(np.uint8))
        grey.info = image.info
        return grey
    if image.mode in ("P", "1") or "transparency" in image.info:
        has_transparency = "A" in image.getbands() or "transparency" in image.info
        return image.convert("RGBA" if has_transparency else "RGB")
    return image


def to_rgb(image: Image.Image) -> tuple[Image.Image, bytes | None]:
    """Return RGB pixels and the ICC profile that describes them. Transparent areas become white."""
    profile = image.info.get("icc_profile")
    if "A" in image.getbands():
        rgba = image.convert("RGBA")
        flat = Image.alpha_composite(Image.new("RGBA", rgba.size, "white"), rgba).convert("RGB")
        return flat, profile if image.mode == "RGBA" else None
    if image.mode == "RGB":
        return image, profile
    # The profile of a greyscale or CMYK photo does not fit RGB pixels, so it is applied instead of kept.
    if profile:
        try:
            source = ImageCms.ImageCmsProfile(io.BytesIO(profile))
            converted = ImageCms.profileToProfile(image, source, ImageCms.createProfile("sRGB"), outputMode="RGB")
            if converted:
                return converted, None
        except (ImageCms.PyCMSError, OSError):
            # A damaged profile. The plain conversion below is the best that remains.
            pass
    return image.convert("RGB"), None
