import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fitCrop, moveCrop, newPresetSchema, normalAngle, type Crop, type CropEdit, type Size } from '../src/index.ts';

interface Case {
  photo: Size;
  output: Size;
  crop: CropEdit;
  expected: Crop;
}
const cases = JSON.parse(
  readFileSync(new URL('../../../tests/fixtures/crop-cases.json', import.meta.url), 'utf8'),
) as Case[];

const expectCrop = (actual: Crop, expected: Crop, digits = 4) => {
  for (const key of ['centreX', 'centreY', 'width', 'height', 'angle'] as const) {
    expect(actual[key], key).toBeCloseTo(expected[key], digits);
  }
};

describe('crop geometry', () => {
  it('keeps crops inside the photo, in the shape of the size', () => {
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

describe('custom photo sizes', () => {
  const size = { name: 'Student ID', width: 300, height: 400, dpi: 300, eyeLine: 0.45, headHeight: 0.6 };
  it('accepts a head that fits and refuses one that does not', () => {
    expect(newPresetSchema.safeParse(size).success).toBe(true);
    expect(newPresetSchema.safeParse({ ...size, eyeLine: 0.2 }).success).toBe(false);
    expect(newPresetSchema.safeParse({ ...size, eyeLine: 0.9 }).success).toBe(false);
    expect(newPresetSchema.safeParse({ ...size, width: 6000, height: 50 }).success).toBe(false);
  });
});
