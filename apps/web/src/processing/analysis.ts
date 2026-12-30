/** Decides from the faces found how to crop a photo, and what a person should check. */
import { type Crop, fitCrop, type PhotoFlag, type Preset, type Size } from '@batch-id/contracts';
import { type Face, type FaceFinder, faceSize } from './faces.ts';
import { blur, cut, part, type Pixels, type Point } from './pixels.ts';

const MIN_CONFIDENCE = 0.6;
const MAX_ROLL = 20;
const MAX_YAW = 30;
const MIN_SHARPNESS = 0.03;
const EYES_TO_CROWN = 1.1;
const SHARPNESS_SIZE = 128;
const MIN_ROTATION = 1;
const TOLERANCE = 0.07;

/** The part of a photo size that decides the crop. */
export type CropRules = Pick<Preset, 'width' | 'height' | 'eyeLine' | 'headHeight'>;

export interface Analysis extends Size {
  crop: Crop;
  flags: PhotoFlag[];
  faceCount: number;
  face: Face | null;
}

/**
 * `size` is that of the upright original; `pixels` is a smaller copy of it. Given an area, chosen by the
 * user, looks only there and uses the face nearest to its centre.
 */
export async function analysePhoto(
  size: Size,
  pixels: Pixels,
  preset: CropRules,
  finder: FaceFinder,
  area?: Crop,
): Promise<Analysis> {
  const faces = area ? await findIn(area, size, pixels, finder) : await finder.find(pixels);
  const aspect = preset.width / preset.height;
  const flags: PhotoFlag[] = [];
  let face: Face | null = null;
  let crop: Crop;
  if (!faces[0]) {
    flags.push('no_face');
    crop = area ?? fitCrop(size, aspect, { centreX: size.width / 2, centreY: size.height / 2, height: Infinity, angle: 0 });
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

async function findIn(area: Crop, size: Size, pixels: Pixels, finder: FaceFinder): Promise<Face[]> {
  const scale = size.width / pixels.width;
  const turn = (area.angle * Math.PI) / 180;
  const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  const across = (area.width * cos + area.height * sin) / 2;
  const down = (area.width * sin + area.height * cos) / 2;
  const left = Math.max(0, Math.floor((area.centreX - across) / scale));
  const top = Math.max(0, Math.floor((area.centreY - down) / scale));
  const right = Math.min(pixels.width, Math.ceil((area.centreX + across) / scale));
  const bottom = Math.min(pixels.height, Math.ceil((area.centreY + down) / scale));

  const moved = ([x, y]: Point): Point => [x + left, y + top];
  const faces = (await finder.find(part(pixels, left, top, right, bottom))).map((face): Face => {
    const [x1, y1, x2, y2] = face.box;
    return {
      ...face,
      leftEye: moved(face.leftEye),
      rightEye: moved(face.rightEye),
      chin: moved(face.chin),
      box: [...moved([x1, y1]), ...moved([x2, y2])],
    };
  });
  const distance = ({ box }: Face) =>
    Math.hypot((box[0] + box[2]) / 2 - area.centreX / scale, (box[1] + box[3]) / 2 - area.centreY / scale);
  return faces.sort((a, b) => distance(a) - distance(b)).slice(0, 1);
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
  const softness = Math.max(1, Math.round(scale));
  const [startX, startY] = [(left + right - size) / 2, (top + bottom - size) / 2];
  // Only the face, with enough around it that the blur is the same as in the whole photo.
  const margin = softness + 2;
  const inside = (value: number, length: number) => Math.min(length, Math.max(0, value));
  const [fromX, fromY] = [inside(Math.floor(startX) - margin, pixels.width - 1), inside(Math.floor(startY) - margin, pixels.height - 1)];
  const [toX, toY] = [inside(Math.ceil(startX + size) + margin, pixels.width), inside(Math.ceil(startY + size) + margin, pixels.height)];
  const near = part(pixels, fromX, fromY, Math.max(toX, fromX + 1), Math.max(toY, fromY + 1));
  const view = cut(
    blur(near, softness),
    [scale, 0, startX - fromX, 0, scale, startY - fromY],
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
