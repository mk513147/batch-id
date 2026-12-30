// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { clearHaze, combine, keepPerson, sharpen } from '../src/processing/mask.ts';

const [WIDTH, HEIGHT] = [120, 160];
const FACE = { x: 0.5, y: 0.4, radiusX: 0.1, radiusY: 0.1 };
type Area = [left: number, top: number, right: number, bottom: number, share: number];
/** Rectangles on an empty mask. The later ones win. */
function maskOf(...areas: Area[]) {
  const mask = new Float32Array(WIDTH * HEIGHT);
  for (const [left, top, right, bottom, share] of areas) {
    for (let y = top; y < bottom; y++) mask.fill(share, y * WIDTH + left, y * WIDTH + right);
  }
  return mask;
}
const at = (mask: Float32Array, x: number, y: number) => mask[y * WIDTH + x]!;
const PERSON: Area = [40, 30, 80, 160, 1];

describe('keepPerson', () => {
  it('removes another person and the haze around them, but not loose hair', () => {
    const mask = maskOf([90, 40, 120, 160, 0.3], [95, 45, 120, 160, 1], [36, 30, 40, 160, 0.4], PERSON, [50, 20, 54, 24, 1]);
    keepPerson(mask, WIDTH, HEIGHT, FACE);
    expect(at(mask, 110, 100)).toBe(0);
    expect(at(mask, 91, 100)).toBe(0);
    expect(at(mask, 60, 100)).toBe(1);
    expect(at(mask, 38, 100)).toBeCloseTo(0.4);
    expect(at(mask, 52, 22)).toBe(1);
  });

  it('shares the soft parts between two people who stand close', () => {
    const mask = maskOf(PERSON, [80, 30, 90, 160, 0.4], [90, 30, 120, 160, 1]);
    keepPerson(mask, WIDTH, HEIGHT, FACE);
    expect(at(mask, 81, 100)).toBeCloseTo(0.4);
    expect(at(mask, 88, 100)).toBe(0);
  });

  it('changes nothing when the face was not found, or lies outside', () => {
    for (const face of [{ ...FACE, x: 0.05, y: 0.05, radiusX: 0.02 }, { ...FACE, x: 1.4 }]) {
      const mask = maskOf([0, 60, 20, 160, 1], [100, 100, 110, 160, 1]);
      const before = mask.slice();
      keepPerson(mask, WIDTH, HEIGHT, face);
      expect(mask).toEqual(before);
    }
  });
});

it('clears faint traces and fills faint gaps', () => {
  const mask = Float32Array.from([0, 0.05, 0.5, 0.95, 1]);
  clearHaze(mask);
  expect([...mask]).toEqual([0, 0, expect.closeTo(0.5), 1, 1]);
});

describe('sharpen', () => {
  /** A dark person up to column 60, on a wall of this brightness, with an edge the model found too soft. */
  function edge(wall: number) {
    const photo = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255);
    const mask = new Float32Array(WIDTH * HEIGHT);
    for (let i = 0; i < mask.length; i++) {
      const x = i % WIDTH;
      photo.fill(x < 60 ? 30 : wall, i * 4, i * 4 + 3);
      mask[i] = Math.min(1, Math.max(0, (61.5 - x) / 4));
    }
    return { mask, result: sharpen(mask, photo, WIDTH, HEIGHT) };
  }

  it('follows the colours where they differ', () => {
    const { mask, result } = edge(220);
    expect(at(mask, 59, 80)).toBe(0.625);
    expect(at(result, 59, 80)).toBeGreaterThan(0.75);
    expect(at(result, 60, 80)).toBeLessThan(0.25);
  });

  it('keeps the edge of the model where they do not', () => {
    const { mask, result } = edge(30);
    expect(result).toEqual(mask);
  });
});

describe('combine', () => {
  /** Both find a person in blue. Only the standard model finds the part at the right, which has this colour. */
  function withPart(colour: [number, number, number]) {
    const photo = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255);
    for (let y = 30; y < HEIGHT; y++) {
      for (let x = 40; x < 100; x++) photo.set(x < 80 ? [40, 60, 160] : colour, (y * WIDTH + x) * 4);
    }
    const careful = maskOf(PERSON);
    return at(combine(careful, maskOf(PERSON, [80, 30, 100, 160, 1]), photo, WIDTH, HEIGHT), 90, 100);
  }

  it('keeps a part that only the standard model found if it looks like the person', () => {
    expect(withPart([42, 62, 162])).toBe(1);
  });

  it('leaves it out if it looks different, such as a sofa', () => {
    expect(withPart([150, 30, 40])).toBe(0);
  });

  it('keeps what only the careful model found', () => {
    const photo = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(128);
    expect(at(combine(maskOf(PERSON), maskOf(), photo, WIDTH, HEIGHT), 60, 100)).toBe(1);
  });
});
