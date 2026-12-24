"""Finds faces and the points needed to position them."""

import math
from dataclasses import dataclass

import cv2
import numpy as np

from .models import FACE_DETECTOR, FACE_LANDMARKS, ModelError
from .photo import Pixels

# Input sizes and grid are fixed by the models.
_DETECTOR_SIZE = 192
_DETECTOR_GRID = 48
_LANDMARK_SIZE = 256
# The landmark model expects some space around the face.
_FACE_MARGIN = 1.5
# Finds candidates generously. The landmark model then confirms or refuses each one.
_MIN_DETECTION = 0.3
_MAX_OVERLAP = 0.3
_MAX_CANDIDATES = 5

# Face Mesh point numbers. "Left" and "right" are as seen in the image.
_LEFT_IRIS, _RIGHT_IRIS = 468, 473
_LEFT_CHEEK, _RIGHT_CHEEK = 234, 454
_FOREHEAD, _CHIN = 10, 152
_SURFACE_POINTS = 468

type Point = tuple[float, float]


@dataclass(frozen=True)
class Face:
    """Positions are in pixels of the image that was searched. Angles are in degrees."""

    left_eye: Point
    right_eye: Point
    chin: Point
    # Left, top, right, bottom of the facial surface, without hair.
    box: tuple[float, float, float, float]
    # Clockwise rotation of the eye line, from -180 to 180.
    roll: float
    yaw: float
    pitch: float
    # From 0 to 1, combining how sure both models are.
    confidence: float

    @property
    def size(self) -> float:
        return max(self.box[2] - self.box[0], self.box[3] - self.box[1])


@dataclass(frozen=True)
class _Candidate:
    centre: np.ndarray
    size: float
    angle: float
    score: float


class FaceFinder:
    """Loads the models once. Not safe to use from two threads at the same time."""

    def __init__(self) -> None:
        for model in (FACE_DETECTOR, FACE_LANDMARKS):
            if not model.is_ready():
                raise ModelError(f"{model.file} is missing or damaged. Run: npm run worker:setup")
        self._detector = cv2.dnn.readNetFromTFLite(str(FACE_DETECTOR.path))
        self._landmarks = cv2.dnn.readNetFromTFLite(str(FACE_LANDMARKS.path))
        cells = (np.arange(_DETECTOR_GRID) + 0.5) / _DETECTOR_GRID
        self._anchors = np.stack(np.meshgrid(cells, cells), axis=-1).reshape(-1, 2)

    def find(self, pixels: Pixels) -> list[Face]:
        """Return the faces, largest first. Sideways and upside-down photos are supported."""
        candidates = [found for turns in range(4) for found in self._detect(pixels, turns)]
        # A sideways face can also be found, with misplaced points, in the wrong orientation. The
        # detector is surest about the right one, so that one is measured first and the rest skipped.
        candidates.sort(key=lambda candidate: candidate.score, reverse=True)
        faces: list[Face] = []
        for candidate in candidates:
            if any(math.dist(candidate.centre, _middle(face.box)) < 0.5 * face.size for face in faces):
                continue
            face = self._measure(pixels, candidate)
            if face and not any(_same_face(face, other) for other in faces):
                faces.append(face)
        return sorted(faces, key=lambda face: face.size, reverse=True)

    def _detect(self, pixels: Pixels, quarter_turns: int) -> list[_Candidate]:
        """Search the image after turning it clockwise. The detector only knows roughly upright faces."""
        height, width = pixels.shape[:2]
        scale = max(height, width) / _DETECTOR_SIZE
        to_image = _placement(np.array([width / 2, height / 2]), scale, -90 * quarter_turns, _DETECTOR_SIZE)
        # Averaging first avoids the artefacts of shrinking a large image in one step.
        blurred = cv2.blur(pixels, (max(1, round(scale)),) * 2)
        [boxes, scores] = _run(self._detector, _cut(blurred, to_image, _DETECTOR_SIZE) / 127.5 - 1, [16, 1])
        # Columns: centre x, y, width, height, then six points of which the first two are the eyes.
        boxes = boxes.reshape(-1, 16) / _DETECTOR_SIZE
        confidences = _sigmoid(scores.ravel())
        kept = np.flatnonzero(confidences >= _MIN_DETECTION)
        centres = (boxes[kept, :2] + self._anchors[kept]) * _DETECTOR_SIZE
        sizes = boxes[kept, 2:4] * _DETECTOR_SIZE
        eyes = (boxes[kept, 4:8].reshape(-1, 2, 2) + self._anchors[kept, None]) * _DETECTOR_SIZE
        corners = np.hstack([centres - sizes / 2, sizes])
        chosen = cv2.dnn.NMSBoxes(corners.tolist(), confidences[kept].tolist(), _MIN_DETECTION, _MAX_OVERLAP)
        candidates = []
        for index in np.asarray(chosen, dtype=int).ravel()[:_MAX_CANDIDATES]:
            left, right = _apply(to_image, eyes[index])
            centre = _apply(to_image, centres[index][None])[0]
            size = float(sizes[index].max()) * scale * _FACE_MARGIN
            candidates.append(_Candidate(centre, size, _angle(left, right), float(confidences[kept[index]])))
        return candidates

    def _measure(self, pixels: Pixels, candidate: _Candidate) -> Face | None:
        """Place the landmarks twice: the first pass centres and straightens the view for the second."""
        for _ in range(2):
            scale = candidate.size / _LANDMARK_SIZE
            to_image = _placement(candidate.centre, scale, candidate.angle, _LANDMARK_SIZE)
            view = _cut(pixels, to_image, _LANDMARK_SIZE) / 255
            [landmarks, presence] = self._landmark_outputs(view)
            presence = float(_sigmoid(presence))
            if presence < 0.5:
                return None
            points = np.column_stack([_apply(to_image, landmarks[:, :2]), landmarks[:, 2] * scale])
            surface = _apply(_inverse_rotation(candidate.angle), points[:_SURFACE_POINTS, :2])
            low, high = surface.min(axis=0), surface.max(axis=0)
            centre = _apply(_rotation(candidate.angle), ((low + high) / 2)[None])[0]
            angle = _angle(points[_LEFT_IRIS], points[_RIGHT_IRIS])
            candidate = _Candidate(centre, float((high - low).max()) * _FACE_MARGIN, angle, candidate.score)
        return _describe(points, presence * candidate.score)

    def _landmark_outputs(self, view: np.ndarray) -> tuple[np.ndarray, float]:
        names = self._landmarks.getUnconnectedOutLayersNames()
        self._landmarks.setInput(_blob(view))
        points, presence, _ = self._landmarks.forward(names)
        return points.reshape(-1, 3), float(presence.ravel()[0])


def _describe(points: np.ndarray, confidence: float) -> Face:
    left_eye, right_eye = points[_LEFT_IRIS], points[_RIGHT_IRIS]
    roll = _angle(left_eye, right_eye)
    level = points.copy()
    level[:, :2] = _apply(_inverse_rotation(roll), points[:, :2])
    across = level[_RIGHT_CHEEK] - level[_LEFT_CHEEK]
    down = level[_CHIN] - level[_FOREHEAD]
    surface = points[:_SURFACE_POINTS]
    return Face(
        left_eye=_point(left_eye),
        right_eye=_point(right_eye),
        chin=_point(points[_CHIN]),
        box=(*_point(surface.min(axis=0)), *_point(surface.max(axis=0))),
        roll=roll,
        yaw=math.degrees(math.atan2(across[2], across[0])),
        pitch=math.degrees(math.atan2(down[2], down[1])),
        confidence=confidence,
    )


def _same_face(face: Face, other: Face) -> bool:
    distance = math.dist(_middle(face.box), _middle(other.box))
    return distance < 0.5 * max(face.size, other.size)


def _middle(box: tuple[float, float, float, float]) -> Point:
    return (box[0] + box[2]) / 2, (box[1] + box[3]) / 2


def _point(values: np.ndarray) -> Point:
    return float(values[0]), float(values[1])


def _angle(left: np.ndarray, right: np.ndarray) -> float:
    return math.degrees(math.atan2(right[1] - left[1], right[0] - left[0]))


def _sigmoid(values: np.ndarray | float) -> np.ndarray:
    return 1 / (1 + np.exp(-np.clip(values, -50, 50)))


def _rotation(degrees: float) -> np.ndarray:
    """A 2x3 matrix that turns points clockwise, as seen in an image."""
    cos, sin = math.cos(math.radians(degrees)), math.sin(math.radians(degrees))
    return np.array([[cos, -sin, 0.0], [sin, cos, 0.0]])


def _inverse_rotation(degrees: float) -> np.ndarray:
    return _rotation(-degrees)


def _placement(centre: np.ndarray, scale: float, angle: float, size: int) -> np.ndarray:
    """A 2x3 matrix from positions in a square model input to positions in the image."""
    matrix = _rotation(angle) * scale
    matrix[:, 2] = centre - matrix[:, :2] @ [size / 2, size / 2]
    return matrix


def _apply(matrix: np.ndarray, points: np.ndarray) -> np.ndarray:
    return points @ matrix[:, :2].T + matrix[:, 2]


def _cut(pixels: Pixels, to_image: np.ndarray, size: int) -> np.ndarray:
    view = cv2.warpAffine(pixels, to_image, (size, size), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    return view.astype(np.float32)


def _blob(view: np.ndarray) -> np.ndarray:
    return view.transpose(2, 0, 1)[None].astype(np.float32)


def _run(net: cv2.dnn.Net, view: np.ndarray, columns: list[int]) -> list[np.ndarray]:
    """Run a detector and return its outputs in a fixed order, told apart by their last dimension."""
    net.setInput(_blob(view))
    outputs = {output.shape[-1]: output for output in net.forward(net.getUnconnectedOutLayersNames())}
    return [outputs[count] for count in columns]
