/** Decisions made from the faces found. `npm run test:processing` measures accuracy on real photos. */
import { describe, expect, it } from 'vitest';
import { analysePhoto, type CropRules } from '../src/processing/analysis.ts';
import type { Face, FaceFinder } from '../src/processing/faces.ts';
import type { Pixels } from '../src/processing/pixels.ts';

const RULES: CropRules = { width: 200, height: 250, eyeLine: 0.4, headHeight: 0.5 };
const FACE: Face = {
  leftEye: [470, 480],
  rightEye: [530, 480],
  chin: [500, 550],
  box: [440, 430, 560, 550],
  roll: 0,
  yaw: 0,
  pitch: 0,
  confidence: 0.9,
};

function pixels(size: number, valueAt: (x: number, y: number) => number): Pixels {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) data.fill(valueAt(i % size, Math.floor(i / size)), i * 4, i * 4 + 4);
  return { data, width: size, height: size };
}
/** Looks random, but is the same every time. */
let seed = 1;
const SHARP = pixels(1000, () => (seed = (seed * 48_271) % 2_147_483_647) % 256);
const SMOOTH = pixels(1000, (_, y) => (y * 255) / 999);

const seen: Pixels[] = [];
const finding = (...faces: Face[]) => ({ find: async (image: Pixels) => (seen.push(image), faces) }) as unknown as FaceFinder;
const analyse = (faces: Face[], image = SHARP, size = 1000) =>
  analysePhoto({ width: size, height: size }, image, RULES, finding(...faces));

describe('photo analysis', () => {
  it('finds nothing wrong with a good photo', async () => {
    const { flags, crop, faceCount } = await analyse([FACE]);
    expect([flags, faceCount]).toEqual([[], 1]);
    // Eyes to chin is 70, so chin to crown is estimated at 147, half of the finished height.
    expect(crop.height).toBeCloseTo(294);
    expect(crop.centreX).toBe(500);
    expect((480 - (crop.centreY - crop.height / 2)) / crop.height).toBeCloseTo(0.4);
  });

  it.each<[string, Partial<Face>]>([
    ['low_confidence', { confidence: 0.59 }],
    ['excessive_tilt', { roll: -21 }],
    ['turned_away', { yaw: 31 }],
    ['tight_framing', { leftEye: [10, 480], rightEye: [70, 480], chin: [40, 550] }],
    ['low_resolution', { chin: [500, 510] }],
  ])('flags %s', async (flag, change) => {
    expect((await analyse([{ ...FACE, ...change }])).flags).toEqual([flag]);
  });

  it('flags a smooth face as blurry', async () => {
    expect((await analyse([FACE], SMOOTH)).flags).toEqual(['blurry']);
  });

  it('corrects tilt only when it is certain and large enough to see', async () => {
    const angle = async (change: Partial<Face>) => (await analyse([{ ...FACE, ...change }])).crop.angle;
    expect(await angle({ roll: 12 })).toBe(12);
    expect(await angle({ roll: 12, confidence: 0.4 })).toBe(0);
    expect(await angle({ roll: -0.9 })).toBe(0);
  });

  it('puts the eyes on the eye line of a turned crop', async () => {
    for (const roll of [-90, -12, 30, 180]) {
      const { crop } = await analyse([{ ...FACE, roll }]);
      const turn = (roll * Math.PI) / 180;
      const [x, y] = [500 - crop.centreX, 480 - crop.centreY];
      expect(x * Math.cos(turn) + y * Math.sin(turn)).toBeCloseTo(0);
      expect((y * Math.cos(turn) - x * Math.sin(turn)) / crop.height + 0.5).toBeCloseTo(0.4);
    }
  });

  it('offers the largest crop when there is no face', async () => {
    const { flags, face, crop } = await analyse([]);
    expect([flags, face]).toEqual([['no_face'], null]);
    expect(crop).toEqual({ centreX: 500, centreY: 500, width: 800, height: 1000, angle: 0 });
  });

  it('uses the first of several faces, which is the largest', async () => {
    const result = await analyse([FACE, { ...FACE, box: [0, 0, 50, 50] }]);
    expect(result).toMatchObject({ flags: ['multiple_faces'], faceCount: 2, face: FACE });
  });

  it('gives positions in pixels of the original', async () => {
    const { face, crop } = await analyse([FACE], SHARP, 2000);
    expect(face!.chin).toEqual([1000, 1100]);
    expect(crop.height).toBeCloseTo(588);
  });

  it('looks only inside an area chosen by the user', async () => {
    const size = { width: 2000, height: 2000 };
    const area = { centreX: 1200, centreY: 1200, width: 800, height: 1000, angle: 0 };
    const near: Face = { ...FACE, leftEye: [170, 230], rightEye: [230, 230], chin: [200, 300], box: [140, 180, 260, 300] };
    const corner: Face = { ...FACE, box: [0, 0, 200, 200] };
    const { face, flags } = await analysePhoto(size, SHARP, RULES, finding(corner, near), area);
    expect([seen.at(-1)!.width, seen.at(-1)!.height]).toEqual([400, 500]);
    // The area starts at (400, 350) in the reduced photo, which is half the size of the original.
    expect(face!.chin).toEqual([1200, 1300]);
    expect(flags).toEqual([]);
    expect((await analysePhoto(size, SHARP, RULES, finding(), area)).crop).toEqual(area);
  });
});
