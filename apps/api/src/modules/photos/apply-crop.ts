import { fitCrop, moveCrop, normalAngle, type Crop, type Size } from '@batch-id/contracts';

type Point = [number, number];

/** A photo's face as measured by the image worker, with the automatic crop made from it. */
export interface FaceInPhoto {
  size: Size;
  autoCrop: Crop;
  leftEye: Point;
  rightEye: Point;
  chin: Point;
}

const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** The unit of length that makes heads of different sizes comparable. */
const eyesToChin = (face: FaceInPhoto) => {
  const [x, y] = middle(face.leftEye, face.rightEye);
  return Math.hypot(face.chin[0] - x, face.chin[1] - y);
};

/**
 * Gives `target` the framing of `source`: the same head size and position in the final photo, and the same
 * extra tilt on top of its own automatic levelling. The result is kept inside the target photo.
 */
export function applyCrop(source: FaceInPhoto & { crop: Crop }, target: FaceInPhoto): Crop {
  const { crop } = source;
  const scale = eyesToChin(target) / eyesToChin(source);
  const eyes = middle(source.leftEye, source.rightEye);
  // How far the crop's centre is from the eyes, measured along the levelled face.
  const level = (source.autoCrop.angle * Math.PI) / 180;
  const [x, y] = [crop.centreX - eyes[0], crop.centreY - eyes[1]];
  const across = x * Math.cos(level) + y * Math.sin(level);
  const down = y * Math.cos(level) - x * Math.sin(level);

  const [centreX, centreY] = middle(target.leftEye, target.rightEye);
  const moved = moveCrop({ centreX, centreY, height: 0, angle: target.autoCrop.angle }, across * scale, down * scale);
  const angle = normalAngle(target.autoCrop.angle + crop.angle - source.autoCrop.angle);
  return fitCrop(target.size, crop.width / crop.height, { ...moved, height: crop.height * scale, angle });
}
