"""Compares final photos made by the browser and by the image worker from the same crops."""

import json
from pathlib import Path

import numpy as np
from PIL import Image, JpegImagePlugin

samples = Path(__file__).parents[1] / "work/photos/samples"
scores = []
for name in json.loads((samples / "renders.json").read_text()):
    python = np.asarray(Image.open(samples / f"{name}.python.png").convert("RGB")).astype(float)
    with Image.open(samples / f"{name}.browser.png") as png, Image.open(samples / f"{name}.browser.jpeg") as jpeg:
        assert png.size == jpeg.size == (413, 531)
        assert [round(value) for image in (png, jpeg) for value in image.info["dpi"]] == [300] * 4
        sampling = JpegImagePlugin.get_sampling(jpeg)
        difference = np.abs(np.asarray(png.convert("RGB")).astype(float) - python)
        jpeg_loss = np.abs(np.asarray(jpeg).astype(float) - np.asarray(png.convert("RGB")).astype(float)).mean()
    profile = "icc" if "icc_profile" in Image.open(samples / f"{name}.jpg").info else "-"
    crop = json.loads((samples / "renders.json").read_text())[name]
    psnr = 10 * np.log10(255**2 / (difference**2).mean())
    scores.append(psnr)
    print(f"{name} angle {crop['angle']:6.1f} {profile:3} difference: mean {difference.mean():.2f}, worst {difference.max():.0f}, "
          f"PSNR {psnr:.1f} dB, JPEG loss {jpeg_loss:.2f}, colour sampling {sampling}, {(samples / f'{name}.browser.jpeg').stat().st_size // 1000} kB")
print(f"all 413x531 at 300 DPI. PSNR median {np.median(scores):.1f}, lowest {min(scores):.1f}")
