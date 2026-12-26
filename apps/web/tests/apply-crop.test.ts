import type { Crop } from '@batch-id/contracts';
import { describe, expect, it } from 'vitest';
import { applyCrop, type FaceInPhoto } from '../src/features/workspace/apply-crop.ts';

const expectCrop = (actual: Crop, expected: Crop) => {
  for (const key of ['centreX', 'centreY', 'width', 'height', 'angle'] as const) {
    expect(actual[key], key).toBeCloseTo(expected[key], 4);
  }
};

/** A face whose eyes are at `eyes`, `scale` times 100 pixels from the chin, tilted by `angle`. */
function face(eyes: [number, number], scale: number, angle: number): FaceInPhoto {
  const turn = (angle * Math.PI) / 180;
  const at = (x: number, y: number): [number, number] => [
    eyes[0] + scale * (x * Math.cos(turn) - y * Math.sin(turn)),
    eyes[1] + scale * (x * Math.sin(turn) + y * Math.cos(turn)),
  ];
  return {
    size: { width: 4000, height: 4000 },
    autoCrop: { centreX: eyes[0], centreY: eyes[1], width: 200 * scale, height: 250 * scale, angle },
    leftEye: at(-30, 0),
    rightEye: at(30, 0),
    chin: at(0, 100),
  };
}

describe('applying one crop to other photos', () => {
  const source = face([1000, 1000], 1, 0);
  // Moved right and down, zoomed out and tilted by the user.
  const edited: Crop = { centreX: 1020, centreY: 1030, width: 240, height: 300, angle: 5 };

  it('changes nothing when applied to the same photo', () => {
    expectCrop(applyCrop({ ...source, crop: edited }, source), edited);
  });

  it('follows the size, position and tilt of the other face', () => {
    const result = applyCrop({ ...source, crop: edited }, face([2000, 1500], 2, 90));
    // Right and down along a face lying on its side are down and left in the photo.
    expectCrop(result, { centreX: 2000 - 60, centreY: 1500 + 40, width: 480, height: 600, angle: 95 });
  });

  it('stays inside the other photo', () => {
    const result = applyCrop({ ...source, crop: edited }, face([20, 20], 1, 0));
    expect(result.centreX).toBeGreaterThan(result.width / 2);
    expect(result.centreY).toBeGreaterThan(result.height / 2);
  });
});
