"""The face models: Google's MediaPipe BlazeFace and Face Mesh V2, both Apache-2.0.

They run in OpenCV. The MediaPipe package is not used because it reports usage to Google.
"""

import hashlib
import io
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path

MODELS_DIR = Path(__file__).parents[3] / "models"
_HUGGING_FACE = "https://huggingface.co/litert-community"


class ModelError(Exception):
    """A model file is missing or is not the expected one."""


@dataclass(frozen=True)
class Model:
    file: str
    sha256: str
    url: str
    # Set when the model is inside a ZIP bundle.
    member: str | None = None

    @property
    def path(self) -> Path:
        return MODELS_DIR / self.file

    def is_ready(self) -> bool:
        return self.path.exists() and hashlib.sha256(self.path.read_bytes()).hexdigest() == self.sha256


FACE_DETECTOR = Model(
    file="blaze_face_full_range.tflite",
    sha256="3698b18f063835bc609069ef052228fbe86d9c9a6dc8dcb7c7c2d69aed2b181b",
    url=f"{_HUGGING_FACE}/MediaPipe-FaceDetector-BlazeFace-Full-Range/resolve/"
    "6bc74b6a14695b84caafcfb763b14ee633f02f60/blaze_face_full_range.tflite",
)
FACE_LANDMARKS = Model(
    file="face_landmarks_detector.tflite",
    sha256="c7d54204ce0448474c7f3fa9af494787c0965cbdd6f20fc72867e43046bd43d5",
    url=f"{_HUGGING_FACE}/MediaPipe-FaceLandmarker/resolve/"
    "cfb66f449dc5cb9f8dada3d52174d4cdae1c9ef1/face_landmarker.task",
    member="face_landmarks_detector.tflite",
)


def download_models() -> None:
    """Download missing models and refuse any file that is not exactly the expected one."""
    MODELS_DIR.mkdir(exist_ok=True)
    for model in (FACE_DETECTOR, FACE_LANDMARKS):
        if model.is_ready():
            continue
        with urllib.request.urlopen(model.url, timeout=60) as response:
            content = response.read()
        if model.member:
            content = zipfile.ZipFile(io.BytesIO(content)).read(model.member)
        if hashlib.sha256(content).hexdigest() != model.sha256:
            raise ModelError(f"{model.file} does not match its expected checksum")
        model.path.write_bytes(content)
