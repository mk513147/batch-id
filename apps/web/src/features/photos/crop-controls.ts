import { largestCropHeight, MIN_CROP_HEIGHT, normalAngle, type Crop, type CropEdit, type Size } from '@batch-id/contracts';

const MAX_ZOOM = 20;

/** Zooms by a factor above 1 to enlarge the face, within what the photo allows. */
export function zoomCrop(size: Size, crop: Crop, factor: number): CropEdit {
  const largest = largestCropHeight(size, crop.width / crop.height, crop.angle);
  const smallest = Math.min(largest, Math.max(MIN_CROP_HEIGHT, largest / MAX_ZOOM));
  return { ...crop, height: Math.min(largest, Math.max(smallest, crop.height / factor)) };
}

/** Zoom for a slider, from the whole photo at 0 to the closest view, in equal steps to the eye. */
export function zoomScale(size: Size, crop: Crop) {
  const largest = largestCropHeight(size, crop.width / crop.height, crop.angle);
  return {
    zoom: Math.log2(largest / crop.height),
    closest: Math.log2(largest / zoomCrop(size, crop, Infinity).height),
    heightAt: (zoom: number) => largest / 2 ** zoom,
  };
}

export const nearestQuarter = (angle: number) => Math.round(angle / 90) * 90;

/** Tilt for a slider: measured from a quarter turn, and positive when the photo turns clockwise. */
export const tiltFrom = (quarter: number, angle: number) => -normalAngle(angle - quarter);
