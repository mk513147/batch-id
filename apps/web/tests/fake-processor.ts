import { fitCrop, type PhotoFlag } from '@batch-id/contracts';
import { vi } from 'vitest';
import type { CropRules } from '../src/processing/analysis.ts';
import type { BackgroundRemover } from '../src/processing/background-remover.ts';
import type { PhotoProcessor } from '../src/processing/photo-processor.ts';
import type { Analysed } from '../src/processing/process.ts';

export const FACE = {
  leftEye: [900, 1400], rightEye: [1100, 1400], chin: [1000, 1700], box: [800, 1200, 1200, 1750], roll: 0, yaw: 0, pitch: 0, confidence: 0.9,
} satisfies Analysed['face'];

/** What the stand-in finds in every photo: a face in the middle of 2000 × 3000 pixels. */
export const analysed = (rules: CropRules, overrides: Partial<Analysed> = {}): Analysed => ({
  width: 2000,
  height: 3000,
  crop: fitCrop({ width: 2000, height: 3000 }, rules.width / rules.height, { centreX: 1000, centreY: 1500, height: 1000, angle: 0 }),
  flags: [] as PhotoFlag[],
  faceCount: 1,
  face: FACE,
  preview: new Blob(['preview']),
  view: null,
  ...overrides,
});

/** Stands in for the face models and the canvas, which jsdom does not have. Set up by resetProcessing. */
export const processing = {
  load: vi.fn<PhotoProcessor['load']>(),
  analyse: vi.fn<PhotoProcessor['analyse']>(),
  view: vi.fn<PhotoProcessor['view']>(),
  render: vi.fn<PhotoProcessor['render']>(),
  stop: vi.fn(),
};

/** Stands in for the background models. */
export const remover = { cut: vi.fn<BackgroundRemover['cut']>(), stop: vi.fn(), onProgress: () => undefined };

export function resetProcessing() {
  for (const mock of [...Object.values(processing), remover.cut, remover.stop]) mock.mockReset();
  remover.cut.mockImplementation(async () => ({ mask: new Blob(['mask']), preview: new Blob(['cutout']), faceKept: 1 }));
  processing.load.mockImplementation(async () => undefined);
  processing.analyse.mockImplementation(async (_file, rules) => analysed(rules));
  processing.view.mockImplementation(async () => new Blob(['view']));
  processing.render.mockImplementation(async (_file, _crop, { format }) => new Blob([`finished ${format}`]));
}

/** For vi.mock, in place of the module with the real background remover. */
export const fakeRemoverModule = {
  BackgroundRemover: class {
    cut = remover.cut;
    stop = remover.stop;
    onProgress = remover.onProgress;
  },
};

/** For vi.mock, in place of the module with the real processor. */
export const fakeModule = {
  canProcessPhotos: vi.fn(() => true),
  PhotoProcessor: class {
    load = processing.load;
    analyse = processing.analyse;
    view = processing.view;
    render = processing.render;
    stop = processing.stop;
  },
};
