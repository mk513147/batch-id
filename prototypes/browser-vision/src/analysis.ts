/** Port of services/worker/src/batchid_worker/vision/analysis.py. Constants must stay equal to that file. */
import { type Crop, fitCrop, type Size } from '../../../packages/contracts/src/crop.ts';
import { type Face, type FaceFinder, faceSize } from './faces.ts';
import { blur, cut, type Pixels, type Point } from './pixels.ts';

const MIN_CONFIDENCE = 0.6;
const MAX_ROLL = 20;
const MAX_YAW = 30;
const MIN_SHARPNESS = 0.03;
const EYES_TO_CROWN = 1.1;
const SHARPNESS_SIZE = 128;
const MIN_ROTATION = 1;
const TOLERANCE = 0.07;

export interface Preset extends Size {
  eyeLine: number;
  headHeight: number;
}

export interface Analysis extends Size {
  crop: Crop;
  flags: string[];
  faceCount: number;
  face: Face | null;
}

/** `size` is that of the upright original; `pixels` is a smaller copy of it. */
export async function analysePhoto(size: Size, pixels: Pixels, preset: Preset, finder: FaceFinder): Promise<Analysis> {
  const faces = await finder.find(pixels);
  const aspect = preset.width / preset.height;
  const flags: string[] = [];
  let face: Face | null = null;
  let crop: Crop;
  if (!faces[0]) {
    flags.push('no_face');
    crop = fitCrop(size, aspect, { centreX: size.width / 2, centreY: size.height / 2, height: Infinity, angle: 0 });
  } else {
    if (faces.length > 1) flags.push('multiple_faces');
    if (sharpness(pixels, faces[0]) < MIN_SHARPNESS) flags.push('blurry');
    face = enlarged(faces[0], size.width / pixels.width);
    const confident = face.confidence >= MIN_CONFIDENCE;
    if (!confident) flags.push('low_confidence');
    if (Math.abs(face.roll) > MAX_ROLL) flags.push('excessive_tilt');
    if (Math.abs(face.yaw) > MAX_YAW) flags.push('turned_away');
    const eyes: Point = [(face.leftEye[0] + face.rightEye[0]) / 2, (face.leftEye[1] + face.rightEye[1]) / 2];
    const headHeight = Math.hypot(eyes[0] - face.chin[0], eyes[1] - face.chin[1]) * (1 + EYES_TO_CROWN);
    const angle = confident && Math.abs(face.roll) >= MIN_ROTATION ? face.roll : 0;
    const height = headHeight / preset.headHeight;
    const below = (0.5 - preset.eyeLine) * height;
    const turn = (angle * Math.PI) / 180;
    const wanted = { centreX: eyes[0] - Math.sin(turn) * below, centreY: eyes[1] + Math.cos(turn) * below, height, angle };
    crop = fitCrop(size, aspect, wanted);
    const moved = Math.hypot(wanted.centreX - crop.centreX, wanted.centreY - crop.centreY);
    if (Math.max(moved, height - crop.height) > TOLERANCE * height) flags.push('tight_framing');
  }
  if (Math.round(crop.height) < preset.height) flags.push('low_resolution');
  return { width: size.width, height: size.height, crop, flags, faceCount: faces.length, face };
}

function enlarged(face: Face, scale: number): Face {
  const scaled = <T extends number[]>(values: T) => values.map((value) => value * scale) as T;
  return {
    ...face,
    leftEye: scaled(face.leftEye),
    rightEye: scaled(face.rightEye),
    chin: scaled(face.chin),
    box: scaled(face.box),
  };
}

function sharpness(pixels: Pixels, face: Face): number {
  const [left, top, right, bottom] = face.box;
  const size = faceSize(face);
  const scale = size / SHARPNESS_SIZE;
  const smoothed = blur(pixels, Math.max(1, Math.round(scale)));
  const view = cut(
    smoothed,
    [scale, 0, (left + right - size) / 2, 0, scale, (top + bottom - size) / 2],
    SHARPNESS_SIZE,
    true,
  );
  const grey = Float32Array.from({ length: SHARPNESS_SIZE ** 2 }, (_, i) =>
    Math.round(0.299 * view[i * 3]! + 0.587 * view[i * 3 + 1]! + 0.114 * view[i * 3 + 2]!),
  );
  // Positions outside the view mirror its inside, as in OpenCV.
  const mirror = (i: number) => (i < 0 ? 1 : i >= SHARPNESS_SIZE ? SHARPNESS_SIZE - 2 : i);
  const at = (x: number, y: number) => grey[mirror(y) * SHARPNESS_SIZE + mirror(x)]!;
  const detail = grey.map((value, i) => {
    const x = i % SHARPNESS_SIZE;
    const y = Math.floor(i / SHARPNESS_SIZE);
    return at(x - 1, y) + at(x + 1, y) + at(x, y - 1) + at(x, y + 1) - 4 * value;
  });
  return variance(detail) / (variance(grey) + 25);
}

function variance(values: Float32Array): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
}
