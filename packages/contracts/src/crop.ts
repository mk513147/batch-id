import { z } from 'zod';

/** Below this the photo has too few pixels to show anything useful. */
export const MIN_CROP_HEIGHT = 40;

const position = z.number().min(0).max(100_000);

/**
 * What a user can change about a crop: a rectangle around a centre, turned clockwise by `angle` degrees.
 * Positions are in pixels of the original photo, turned the right way up. The width follows from the photo size.
 */
export const cropEditSchema = z.object({
  centreX: position,
  centreY: position,
  height: z.number().min(MIN_CROP_HEIGHT).max(200_000),
  angle: z.number().min(-180).max(180),
});
export type CropEdit = z.infer<typeof cropEditSchema>;

export const cropSchema = cropEditSchema.extend({ height: z.number().positive(), width: z.number().positive() });
export type Crop = z.infer<typeof cropSchema>;

export interface Size {
  width: number;
  height: number;
}

/** Size of the upright box around a turned crop that is one pixel high. */
function boxAround(aspect: number, angle: number): Size {
  const turn = (angle * Math.PI) / 180;
  const cos = Math.abs(Math.cos(turn));
  const sin = Math.abs(Math.sin(turn));
  return { width: aspect * cos + sin, height: aspect * sin + cos };
}

/** Height of the largest crop of this shape and angle that fits in the photo. */
export function largestCropHeight(photo: Size, aspect: number, angle: number): number {
  const box = boxAround(aspect, angle);
  return Math.min(photo.width / box.width, photo.height / box.height);
}

/**
 * Shrinks a crop that is larger than the photo, then moves it inside. Same rules as `_fit` in the image
 * worker's crop.py; tests/fixtures/crop-cases.json keeps the two in step.
 */
export function fitCrop(photo: Size, aspect: number, crop: CropEdit): Crop {
  const box = boxAround(aspect, crop.angle);
  const height = Math.min(crop.height, largestCropHeight(photo, aspect, crop.angle));
  const inside = (centre: number, side: number, length: number) =>
    Math.min(Math.max(centre, (side * height) / 2), length - (side * height) / 2);
  return {
    centreX: inside(crop.centreX, box.width, photo.width),
    centreY: inside(crop.centreY, box.height, photo.height),
    width: height * aspect,
    height,
    angle: crop.angle,
  };
}

/** Moves a crop by a distance measured along its own edges, as seen on screen. */
export function moveCrop(crop: CropEdit, across: number, down: number): CropEdit {
  const turn = (crop.angle * Math.PI) / 180;
  return {
    ...crop,
    centreX: crop.centreX + across * Math.cos(turn) - down * Math.sin(turn),
    centreY: crop.centreY + across * Math.sin(turn) + down * Math.cos(turn),
  };
}

/** Brings an angle into the range from -180 to 180. */
export function normalAngle(angle: number): number {
  return ((((angle + 180) % 360) + 360) % 360) - 180;
}

/** True if the crop has at least as many pixels as the final photo, so nothing has to be made up. */
export function hasEnoughPixels(crop: Pick<Crop, 'height'>, output: Pick<Size, 'height'>): boolean {
  return Math.round(crop.height) >= output.height;
}
