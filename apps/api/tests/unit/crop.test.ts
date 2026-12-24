import { readFileSync } from 'node:fs';
import { fitCrop, moveCrop, newPresetSchema, normalAngle, type Crop, type CropEdit, type Size } from '@batch-id/contracts';
import { describe, expect, it } from 'vitest';
import { applyCrop, type FaceInPhoto } from '../../src/modules/photos/apply-crop.ts';

interface Case {
  photo: Size;
  output: Size;
  crop: CropEdit;
  expected: Crop;
}
const cases = JSON.parse(
  readFileSync(new URL('../../../../tests/fixtures/crop-cases.json', import.meta.url), 'utf8'),
) as Case[];

const expectCrop = (actual: Crop, expected: Crop, digits = 4) => {
  for (const key of ['centreX', 'centreY', 'width', 'height', 'angle'] as const) {
    expect(actual[key], key).toBeCloseTo(expected[key], digits);
  }
};

describe('crop geometry', () => {
  it('fits crops exactly as the image worker does', () => {
    expect(cases).toHaveLength(30);
    for (const { photo, output, crop, expected } of cases) {
      expectCrop(fitCrop(photo, output.width / output.height, crop), expected);
    }
  });

  it('moves along the edges of a turned crop', () => {
    const moved = moveCrop({ centreX: 100, centreY: 100, height: 50, angle: 90 }, 10, 0);
    expect(moved.centreX).toBeCloseTo(100);
    expect(moved.centreY).toBeCloseTo(110);
  });

  it('keeps angles between -180 and 180', () => {
    expect([190, -190, 360, 45].map(normalAngle)).toEqual([-170, 170, 0, 45]);
  });
});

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

describe('custom photo sizes', () => {
  const size = { name: 'Student ID', width: 300, height: 400, dpi: 300, eyeLine: 0.45, headHeight: 0.6 };
  it('accepts a head that fits and refuses one that does not', () => {
    expect(newPresetSchema.safeParse(size).success).toBe(true);
    expect(newPresetSchema.safeParse({ ...size, eyeLine: 0.2 }).success).toBe(false);
    expect(newPresetSchema.safeParse({ ...size, eyeLine: 0.9 }).success).toBe(false);
    expect(newPresetSchema.safeParse({ ...size, width: 6000, height: 50 }).success).toBe(false);
  });
});
