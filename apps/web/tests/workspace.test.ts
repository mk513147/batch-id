import type { Account, Batch, Photo } from '@batch-id/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unsavedPhotos, viewPhotos } from '../src/features/workspace/photo-view.ts';
import { Workspace, type WorkspaceDependencies } from '../src/features/workspace/workspace.ts';
import { ApiClientError } from '../src/lib/api-client.ts';
import { PhotoError } from '../src/processing/photo-file.ts';
import { BackgroundError } from '../src/processing/background-remover.ts';
import { analysed, processing, remover, resetProcessing } from './fake-processor.ts';
import { account, batchOf, fingerprintOf, photoOf, plan, PRESETS, png } from './support.tsx';

const [SMALL, LARGE] = [PRESETS[0]!, PRESETS[1]!];
const JPEG = { format: 'jpeg', enlarge: false } as const;
const fileOf = (seed: number, name = `${seed}.png`) => new File([png(seed)], name);
const print = (seed: number) => fingerprintOf(png(seed));

beforeEach(() => {
  resetProcessing();
  URL.createObjectURL = vi.fn(() => `blob:${crypto.randomUUID()}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => void vi.useRealTimers());

function setup(photos: Photo[] = [], options: { account?: Account } = {}) {
  let batch: Batch = batchOf(photos, photos.length > 0 ? {} : { preset: null });
  const deps = {
    processor: processing,
    remover,
    getBatch: () => batch,
    getAccount: () => options.account ?? account,
    updateBatch: vi.fn(async (change: (batch: Batch) => Batch) => void (batch = change(batch))),
    setSize: vi.fn(async (presetId: string) => ({ ...batch, preset: PRESETS.find(({ id }) => id === presetId)! })),
    send: vi.fn<WorkspaceDependencies['send']>(async (fingerprint, { details, file }) =>
      photoOf({
        id: batch.photos.find((photo) => photo.fingerprint === fingerprint)?.id ?? crypto.randomUUID(),
        fingerprint,
        name: details.name,
        crop: { ...details.crop, width: 1 },
        background: details.background,
        output: { format: details.format, bytes: file.size },
      }),
    ),
    removeFinished: vi.fn(async (id: string) => ({ ...batch.photos.find((photo) => photo.id === id)!, status: 'skipped' as const, output: null })),
    refreshAccount: vi.fn(async () => undefined),
    refreshBatch: vi.fn(async () => undefined),
  } satisfies WorkspaceDependencies;
  const workspace = new Workspace(deps);
  const views = () => viewPhotos(batch, workspace.getState());
  return { workspace, deps, views, unsaved: () => unsavedPhotos(views()).length, files: () => workspace.getState().files };
}

describe('adding files', () => {
  it('recognises photos by content and refuses the others', async () => {
    const t = setup();
    await t.workspace.add([
      fileOf(1, 'folder\\me.png'),
      fileOf(1, 'copy.png'),
      new File(['text'], 'photo.jpg'),
      new File(['text'], 'photos.zip'),
      new File([png(2).subarray(0, 30)], 'cut.png'),
      new File([png(3, 20_000, 20_000)], 'huge.png'),
    ]);
    expect(t.files().map((file) => file.reason ?? file.status)).toEqual([
      'added', 'duplicate', 'unsupported_type', 'invalid_archive', 'damaged', 'too_many_pixels',
    ]);
    expect(t.views()).toMatchObject([{ fingerprint: print(1), name: 'me.png', status: 'waiting' }]);
  });

  it('refuses files above the limits of the plan, but not photos that were counted before', async () => {
    const stored = [photoOf({ fingerprint: print(1) }), photoOf(), photoOf()];
    const t = setup(stored);
    // The plan allows 5 photos in a batch.
    await t.workspace.add([fileOf(2), fileOf(3), fileOf(4), fileOf(1)]);
    expect(t.files().map((file) => file.reason)).toEqual([undefined, undefined, 'batch_limit', undefined]);
    for (const usage of [{ used: 46, reserved: 3 }, { used: 6, reserved: 3, usedByOthers: 40 }]) {
      const month = setup([], { account: { ...account, usage: { ...account.usage, ...usage } } });
      await month.workspace.add([fileOf(1), fileOf(2)]);
      expect(month.files().map((file) => file.reason)).toEqual([undefined, 'period_limit']);
    }
    const small = setup([], { account: { ...account, plan: { ...account.plan, maxFileBytes: 50 } } });
    await small.workspace.add([fileOf(1)]);
    expect(small.files()[0]!.reason).toBe('file_too_large');
  });

  it('takes a file off the list again', async () => {
    const t = setup();
    await t.workspace.add([fileOf(1), fileOf(2)]);
    t.workspace.removeFile(t.files()[0]!.key);
    expect(t.views().map((photo) => photo.name)).toEqual(['2.png']);
  });

  it('keeps the order in which photos were added', async () => {
    const [first, second] = [photoOf({ name: 'a', fingerprint: print(1) }), photoOf({ name: 'b', fingerprint: print(2) })];
    const t = setup([first, second]);
    await t.workspace.add([fileOf(3), fileOf(1)]);
    expect(t.views().map((photo) => photo.fingerprint)).toEqual([print(1), print(2), print(3)]);
  });
});

describe('preparing', () => {
  it('proposes crops, explains failures and tries once more when it was not the photo', async () => {
    const t = setup();
    processing.analyse
      .mockRejectedValueOnce(new PhotoError('unreadable'))
      .mockRejectedValueOnce(new PhotoError('failed'))
      .mockImplementationOnce(async (_file, rules) => analysed(rules, { flags: ['blurry'] }));
    await t.workspace.add([fileOf(1), fileOf(2), fileOf(3)]);
    await t.workspace.prepare(SMALL);
    expect(t.views().map(({ status, failure }) => failure ?? status).toSorted()).toEqual(['damaged', 'needs_review', 'ready']);
    expect(processing.analyse).toHaveBeenCalledTimes(4);
    expect(t.workspace.getState().task).toBeNull();
    // Adding the damaged photo again gives it another chance.
    const failed = t.views().find((photo) => photo.failure)!;
    await t.workspace.add([1, 2, 3].map((seed) => fileOf(seed)).filter((file) => file.name === failed.name));
    await t.workspace.prepare(SMALL);
    expect(t.views().filter((photo) => photo.failure)).toEqual([]);
  });

  it('brings back the crop of a photo saved before, but not in another size', async () => {
    const crop = { centreX: 900, centreY: 1400, width: 700, height: 900, angle: 3 };
    const t = setup([photoOf({ fingerprint: print(1), crop })]);
    expect(t.views()[0]).toMatchObject({ status: 'ready', prepared: null, saved: true });
    await t.workspace.add([fileOf(1)]);
    await t.workspace.prepare(SMALL);
    expect(t.views()[0]).toMatchObject({ prepared: { crop }, saved: true, edited: true });
    expect(t.unsaved()).toBe(0);
    await t.workspace.prepare(LARGE);
    expect(t.views()[0]).toMatchObject({ prepared: { crop: { height: 1000 } }, saved: false, edited: false });
    expect(t.unsaved()).toBe(1);
  });

  it('can be cancelled and continued', async () => {
    const t = setup();
    await t.workspace.add([fileOf(1), fileOf(2)]);
    processing.analyse.mockImplementationOnce(async (_file, rules) => {
      t.workspace.cancel();
      return analysed(rules);
    });
    await t.workspace.prepare(SMALL);
    expect(t.views().some((photo) => photo.status === 'waiting')).toBe(true);
    expect(t.workspace.getState()).toMatchObject({ task: null, problem: null });
    await t.workspace.prepare(SMALL);
    expect(t.views().map((photo) => photo.status)).toEqual(['ready', 'ready']);
  });

  it('says so when the face finder cannot be loaded', async () => {
    const t = setup();
    processing.load.mockRejectedValueOnce(new PhotoError('failed'));
    await t.workspace.add([fileOf(1)]);
    await t.workspace.prepare(SMALL);
    expect(t.workspace.getState().problem).toContain('The face finder could not be started');
  });

  it('frees everything when cleared, and can be used again', async () => {
    const t = setup();
    await t.workspace.add([fileOf(1)]);
    await t.workspace.prepare(SMALL);
    const { preview } = t.views()[0]!.prepared!;
    t.workspace.clear();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(preview);
    expect(t.views()).toEqual([]);
    await t.workspace.add([fileOf(1)]);
    expect(t.views()).toHaveLength(1);
  });
});

describe('saving', () => {
  async function prepared(seeds: number[], ...options: Parameters<typeof setup>) {
    const t = setup(...options);
    await t.workspace.add(seeds.map((seed) => fileOf(seed)));
    await t.workspace.prepare(SMALL);
    return t;
  }

  it('sets the size, sends each photo once and nothing when all are saved', async () => {
    const t = await prepared([1, 2]);
    await t.workspace.save(JPEG);
    expect(t.deps.setSize).toHaveBeenCalledExactlyOnceWith(SMALL.id);
    expect(t.deps.send).toHaveBeenCalledTimes(2);
    const [fingerprint, { details, sha256 }] = t.deps.send.mock.calls[0]!;
    expect(fingerprint).toBe(print(1));
    expect(sha256).toBe(fingerprintOf(new TextEncoder().encode('finished jpeg')));
    expect(details).toMatchObject({ name: '1.png', presetId: SMALL.id, format: 'jpeg', size: { width: 2000, height: 3000 }, flags: [] });
    expect(details.crop).toEqual({ centreX: 1000, centreY: 1500, height: 1000, angle: 0 });
    expect(t.views().every((photo) => photo.saved)).toBe(true);
    expect(t.deps.refreshAccount).toHaveBeenCalled();
    await t.workspace.save(JPEG);
    expect(t.deps.send).toHaveBeenCalledTimes(2);
  });

  it('saves again after a change, or in another format', async () => {
    const t = await prepared([1, 2]);
    await t.workspace.save(JPEG);
    const crop = { ...t.views()[0]!.prepared!.crop, centreX: 950 };
    t.workspace.setCrop(print(1), crop);
    expect(t.unsaved()).toBe(1);
    await t.workspace.save(JPEG);
    expect(t.deps.send).toHaveBeenCalledTimes(3);
    await t.workspace.save({ format: 'png', enlarge: false });
    expect(t.deps.send).toHaveBeenCalledTimes(5);
  });

  it('leaves small photos out unless they may be enlarged', async () => {
    processing.analyse.mockImplementationOnce(async (_file, rules) => {
      const { crop } = analysed(rules);
      return analysed(rules, { crop: { ...crop, width: crop.width / 4, height: 250 }, flags: ['low_resolution'] });
    });
    const t = await prepared([1, 2]);
    await t.workspace.save(JPEG);
    expect(t.deps.send).toHaveBeenCalledTimes(1);
    // The user has decided to leave it out.
    expect(t.unsaved()).toBe(0);
    await t.workspace.save({ format: 'jpeg', enlarge: true });
    expect(t.deps.send).toHaveBeenCalledTimes(2);
    expect(t.deps.send.mock.lastCall![1].details.flags).toEqual(['low_resolution']);
  });

  it('retries after a lost connection, renewing the session', async () => {
    const t = await prepared([1]);
    vi.useFakeTimers();
    t.deps.send.mockRejectedValueOnce(new ApiClientError('NETWORK', 'Offline.'));
    const saving = t.workspace.save(JPEG);
    await vi.waitFor(() => expect(t.deps.send).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(2_100);
    await saving;
    expect(t.deps.send).toHaveBeenCalledTimes(2);
    expect(t.deps.refreshAccount).toHaveBeenCalledTimes(2);
    expect(t.views()[0]!.saved).toBe(true);
  });

  it('stops at an error that would repeat, and keeps what is saved', async () => {
    const t = await prepared([1, 2, 3, 4, 5]);
    let sent = 0;
    const send = t.deps.send.getMockImplementation()!;
    t.deps.send.mockReset().mockImplementation(async (...args) => {
      if (sent++ > 0) throw new ApiClientError('MONTH_LIMIT', 'You have no photos left this month.');
      return send(...args);
    });
    await t.workspace.save(JPEG);
    expect(t.workspace.getState()).toMatchObject({ task: null, problem: 'You have no photos left this month.' });
    expect(t.views().filter((photo) => photo.saved)).toHaveLength(1);
    expect(t.deps.send.mock.calls.length).toBeLessThanOrEqual(4);
    expect(t.deps.refreshBatch).toHaveBeenCalled();
  });

  it('goes on when one photo cannot be made', async () => {
    const t = await prepared([1, 2]);
    processing.render.mockRejectedValueOnce(new PhotoError('failed'));
    await t.workspace.save(JPEG);
    expect(t.views().map(({ saved, saveFailed }) => [saved, saveFailed])).toEqual([[false, true], [true, false]]);
  });
});

describe('changing photos', () => {
  async function two() {
    const t = setup();
    await t.workspace.add([fileOf(1), fileOf(2)]);
    await t.workspace.prepare(SMALL);
    return t;
  }

  it('applies the framing of one photo to the others', async () => {
    const t = await two();
    const crop = { ...t.views()[0]!.prepared!.crop, centreX: 950, centreY: 1450 };
    t.workspace.setCrop(print(1), crop);
    t.workspace.applyToAll(print(1));
    expect(t.views()[1]!.prepared!.crop).toMatchObject({ centreX: 950, centreY: 1450 });
  });

  it('takes the finished version of a photo out when it is left out', async () => {
    const t = await two();
    await t.workspace.save(JPEG);
    await t.workspace.skip(print(1));
    expect(t.deps.removeFinished).toHaveBeenCalledTimes(1);
    expect(t.views()[0]).toMatchObject({ status: 'skipped', finished: null });
    expect(t.unsaved()).toBe(0);
    t.workspace.bringBack(print(1));
    expect(t.views()[0]).toMatchObject({ status: 'ready', saved: false });
  });

  it('uses the face found in the chosen frame', async () => {
    const t = await two();
    const area = t.views()[0]!.prepared!.crop;
    processing.analyse.mockImplementationOnce(async (_file, rules, options) => {
      expect(options!.area).toEqual(area);
      return analysed(rules, { crop: { ...area, centreX: 777 }, flags: ['turned_away'] });
    });
    expect(await t.workspace.findFaceIn(print(1), area)).toMatchObject({ centreX: 777 });
    expect(t.views()[0]).toMatchObject({ status: 'needs_review', edited: false, flags: ['turned_away'] });
  });
});

describe('backgrounds', () => {
  const paid = { ...account, plan: plan('pro', { maxBackgroundsPerPeriod: null, fullBackgrounds: true, singleBackgrounds: true, outputFormats: ['jpeg', 'png'] }) };
  const free = (backgrounds: number) => ({ ...account, usage: { ...account.usage, backgrounds } });
  async function prepared(seeds: number[], options: Parameters<typeof setup>[1] = { account: paid }, photos: Photo[] = []) {
    const t = setup(photos, options);
    await t.workspace.add(seeds.map((seed) => fileOf(seed)));
    return t;
  }
  const settled = (t: ReturnType<typeof setup>) =>
    vi.waitFor(() => expect(t.views().filter((photo) => photo.background && !photo.cutout && !photo.cutoutFailed)).toEqual([]));

  it('keeps the original unless a background is chosen', async () => {
    const t = await prepared([1]);
    await t.workspace.prepare(SMALL);
    await t.workspace.save(JPEG);
    expect(remover.cut).not.toHaveBeenCalled();
    expect(t.deps.send.mock.lastCall![1].details.background).toBeNull();
    expect(processing.render.mock.lastCall![2]).not.toHaveProperty('background');
  });

  it('removes backgrounds after cropping, and saves with the new colour', async () => {
    const t = await prepared([1, 2]);
    t.workspace.setBackground('#ffffff');
    await t.workspace.prepare(SMALL);
    await settled(t);
    expect(remover.cut).toHaveBeenCalledTimes(2);
    const { model, face } = remover.cut.mock.calls[0]![0];
    expect(model).toBe('small');
    // Between the eyes at 1400 and the chin at 1700, in a crop from 1000 to 2000.
    expect(face).toMatchObject({ x: 0.5, y: 0.55 });
    await t.workspace.save(JPEG);
    expect(t.deps.send.mock.lastCall![1].details.background).toEqual({ colour: '#ffffff', improved: false });
    expect(processing.render.mock.lastCall![2].background).toMatchObject({ colour: '#ffffff' });
    expect(t.unsaved()).toBe(0);
    // Another colour needs saving again, but no new cutouts.
    t.workspace.setBackground('#3f7fd6');
    expect(t.unsaved()).toBe(2);
    await t.workspace.save(JPEG);
    expect(remover.cut).toHaveBeenCalledTimes(2);
  });

  it('uses what was drawn while the face was found, but only for the same crop', async () => {
    const t = await prepared([1, 2]);
    t.workspace.setBackground('#ffffff');
    processing.analyse.mockImplementation(async (_file, rules, options) => analysed(rules, { view: options?.withView ? new Blob(['early']) : null }));
    await t.workspace.prepare(SMALL);
    await settled(t);
    expect(processing.view).not.toHaveBeenCalled();
    expect(await remover.cut.mock.calls[0]![0].photo.text()).toBe('early');
    t.workspace.setCrop(print(1), { ...t.views()[0]!.prepared!.crop, centreX: 900 });
    await settled(t);
    expect(processing.view.mock.calls.map(([, crop]) => crop.centreX)).toEqual([900]);
    expect(await remover.cut.mock.lastCall![0].photo.text()).toBe('view');
  });

  it('draws nothing early without a new background', async () => {
    const t = await prepared([1]);
    await t.workspace.prepare(SMALL);
    expect(processing.analyse.mock.lastCall![2]).toMatchObject({ withView: false });
  });

  it('gets the next photo ready while one is cut out, but not more', async () => {
    const t = await prepared([1, 2, 3]);
    await t.workspace.prepare(SMALL);
    let finish = () => undefined as void;
    remover.cut.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve({ mask: new Blob(['mask']), preview: new Blob(['cutout']), faceKept: 1 }))),
    );
    t.workspace.setBackground('#ffffff');
    await vi.waitFor(() => expect(processing.view).toHaveBeenCalledTimes(2));
    expect(remover.cut).toHaveBeenCalledTimes(1);
    finish();
    await settled(t);
    // Each photo only once.
    expect(processing.view).toHaveBeenCalledTimes(3);
    expect(remover.cut).toHaveBeenCalledTimes(3);
  });

  it('makes a new cutout when the crop changes', async () => {
    const t = await prepared([1]);
    t.workspace.setBackground('#ffffff');
    await t.workspace.prepare(SMALL);
    await settled(t);
    const { crop } = t.views()[0]!.prepared!;
    t.workspace.setCrop(print(1), crop);
    expect(t.views()[0]!.cutout).not.toBeNull();
    t.workspace.setCrop(print(1), { ...crop, centreX: 900 });
    expect(t.views()[0]!.cutout).toBeNull();
    await settled(t);
    expect(remover.cut).toHaveBeenCalledTimes(2);
    expect(t.views()[0]!.cutout!.crop.centreX).toBe(900);
  });

  it('does not use a cutout whose crop changed while it was made', async () => {
    const t = await prepared([1]);
    t.workspace.setBackground('#ffffff');
    remover.cut.mockImplementationOnce(async () => {
      t.workspace.setCrop(print(1), { ...t.views()[0]!.prepared!.crop, centreX: 900 });
      return { mask: new Blob(['old']), preview: new Blob(['old']), faceKept: 1 };
    });
    await t.workspace.prepare(SMALL);
    await settled(t);
    expect(await t.views()[0]!.cutout!.mask.text()).toBe('mask');
  });

  it('marks a cutout without the whole face, and improves only the chosen photo', async () => {
    const t = await prepared([1, 2]);
    t.workspace.setBackground('#ffffff');
    remover.cut.mockImplementationOnce(async () => ({ mask: new Blob(['bad']), preview: new Blob(['bad']), faceKept: 0.4 }));
    await t.workspace.prepare(SMALL);
    await settled(t);
    expect(t.views().map(({ status, flags }) => [status, flags])).toEqual([['needs_review', ['unclear_background']], ['ready', []]]);
    t.workspace.improve([print(1)]);
    await settled(t);
    expect(remover.cut.mock.calls.map(([{ model }]) => model)).toEqual(['small', 'small', 'large']);
    expect(t.views()[0]).toMatchObject({ status: 'ready', background: { improved: true } });
    await t.workspace.save(JPEG);
    // Going back needs a new cutout and saving again.
    t.workspace.improve([print(1)], false);
    expect(t.unsaved()).toBe(1);
    await settled(t);
    expect(remover.cut.mock.lastCall![0].model).toBe('small');
    expect(t.views()[0]!.background).toEqual({ colour: '#ffffff', improved: false });
  });

  it('never saves the original background in place of a cutout that failed', async () => {
    const t = await prepared([1]);
    t.workspace.setBackground('#ffffff');
    remover.cut.mockRejectedValue(new BackgroundError('failed'));
    await t.workspace.prepare(SMALL);
    await settled(t);
    expect(t.views()[0]).toMatchObject({ status: 'needs_review', cutoutFailed: true });
    await t.workspace.save(JPEG);
    expect(t.deps.send).not.toHaveBeenCalled();
    expect(t.views()[0]!.saveFailed).toBe(true);
    t.workspace.setPhotoBackground(print(1), null);
    await t.workspace.save(JPEG);
    expect(t.deps.send.mock.lastCall![1].details.background).toBeNull();
  });

  it('stops when the model cannot be loaded, and can be started again', async () => {
    const t = await prepared([1, 2]);
    t.workspace.setBackground('#ffffff');
    remover.cut.mockRejectedValueOnce(new BackgroundError('unavailable'));
    await t.workspace.prepare(SMALL);
    await vi.waitFor(() => expect(t.workspace.getState().backgroundStopped).toBe(true));
    await t.workspace.removeBackgrounds();
    expect(t.workspace.getState().backgroundStopped).toBe(false);
    expect(t.views().every((photo) => photo.cutout)).toBe(true);
  });

  it('gives the monthly allowance to the first photos and lets the user move it', async () => {
    const t = await prepared([1, 2, 3], { account: free(8) });
    t.workspace.setBackground('#ffffff');
    await t.workspace.prepare(SMALL);
    await settled(t);
    const chosen = () => t.views().map((photo) => photo.background !== null);
    expect(chosen()).toEqual([true, true, false]);
    t.workspace.setPhotoBackground(print(3), '#ffffff');
    expect(chosen()).toEqual([true, true, false]);
    t.workspace.setPhotoBackground(print(1), null);
    t.workspace.setPhotoBackground(print(3), '#ffffff');
    expect(chosen()).toEqual([false, true, true]);
    // Photos added later get what is left, which is nothing.
    await t.workspace.add([fileOf(4)]);
    expect(chosen()).toEqual([false, true, true, false]);
  });

  it('brings back the background a photo was saved with, without counting it again', async () => {
    const crop = { centreX: 1000, centreY: 1500, width: (1000 * 413) / 531, height: 1000, angle: 0 };
    const stored = [
      photoOf({ fingerprint: print(1), crop, background: { colour: '#ffffff', improved: false } }),
      photoOf({ fingerprint: print(2), crop }),
    ];
    const t = await prepared([1, 2], { account: free(10) }, stored);
    await t.workspace.prepare(SMALL);
    await settled(t);
    expect(t.views().map((photo) => photo.background?.colour)).toEqual(['#ffffff', undefined]);
    expect(t.unsaved()).toBe(0);
  });

  it('gives single photos their own background, without new cutouts', async () => {
    const t = await prepared([1, 2, 3]);
    t.workspace.setBackground('#ffffff');
    await t.workspace.prepare(SMALL);
    await settled(t);
    const colours = () => t.views().map((photo) => photo.background?.colour);
    t.workspace.setPhotoBackground(print(2), '#c62828');
    t.workspace.setPhotoBackground(print(3), 'transparent');
    expect(colours()).toEqual(['#ffffff', '#c62828', 'transparent']);
    await t.workspace.save(JPEG);
    const sent = new Map(t.deps.send.mock.calls.map(([fingerprint, { details }]) => [fingerprint, [details.background?.colour, details.format]]));
    expect([1, 2, 3].map((seed) => sent.get(print(seed)))).toEqual([['#ffffff', 'jpeg'], ['#c62828', 'jpeg'], ['transparent', 'png']]);
    expect(t.unsaved()).toBe(0);
    expect(remover.cut).toHaveBeenCalledTimes(3);
    // The batch leaves them alone, until the user wants one background for all.
    t.workspace.setBackground('#3f7fd6');
    expect(colours()).toEqual(['#3f7fd6', '#c62828', 'transparent']);
    t.workspace.setBackground('#3f7fd6', true);
    expect(colours()).toEqual(['#3f7fd6', '#3f7fd6', '#3f7fd6']);
  });

  it('lets other plans choose only between the original and the background of the batch', async () => {
    const t = await prepared([1, 2], { account: { ...paid, plan: { ...paid.plan, singleBackgrounds: false } } });
    await t.workspace.prepare(SMALL);
    const colours = () => t.views().map((photo) => photo.background?.colour);
    t.workspace.setPhotoBackground(print(1), '#c62828');
    expect(colours()).toEqual([undefined, undefined]);
    t.workspace.setBackground('#3f7fd6');
    t.workspace.setPhotoBackground(print(1), '#c62828');
    t.workspace.setPhotoBackground(print(2), null);
    expect(colours()).toEqual(['#3f7fd6', undefined]);
    t.workspace.setPhotoBackground(print(2), '#3f7fd6');
    expect(colours()).toEqual(['#3f7fd6', '#3f7fd6']);
  });

  it('gives one photo a background while the batch keeps its own, also after saving', async () => {
    const t = await prepared([1, 2]);
    await t.workspace.prepare(SMALL);
    t.workspace.setPhotoBackground(print(1), '#c62828');
    await settled(t);
    await t.workspace.save(JPEG);
    expect(remover.cut).toHaveBeenCalledTimes(1);
    expect(t.views().map((photo) => photo.background?.colour)).toEqual(['#c62828', undefined]);
    expect(t.unsaved()).toBe(0);
  });

  it('brings back different backgrounds, and uses the most common one for new photos', async () => {
    const crop = { centreX: 1000, centreY: 1500, width: (1000 * 413) / 531, height: 1000, angle: 0 };
    const stored = ['#c62828', '#ffffff', '#ffffff'].map((colour, index) =>
      photoOf({ fingerprint: print(index + 1), crop, background: { colour, improved: false } }),
    );
    const t = await prepared([1, 2, 3, 4], undefined, stored);
    expect(t.views().map((photo) => photo.background?.colour)).toEqual(['#c62828', '#ffffff', '#ffffff', '#ffffff']);
  });

  it('counts single backgrounds against the monthly allowance, and keeps them before others', async () => {
    const t = await prepared([1, 2, 3], { account: { ...free(9), plan: plan('free', { singleBackgrounds: true }) } });
    await t.workspace.prepare(SMALL);
    t.workspace.setPhotoBackground(print(3), '#ffffff');
    t.workspace.setPhotoBackground(print(1), '#ffffff');
    const chosen = () => t.views().map((photo) => photo.background !== null);
    expect(chosen()).toEqual([false, false, true]);
    expect([1, 3].map((seed) => t.workspace.canReplaceBackground(print(seed)))).toEqual([false, true]);
    t.workspace.setBackground('#ffffff');
    expect(chosen()).toEqual([false, false, true]);
  });

  it('saves transparent photos as PNG', async () => {
    const t = await prepared([1]);
    t.workspace.setBackground('transparent');
    await t.workspace.prepare(SMALL);
    await t.workspace.save(JPEG);
    expect(t.deps.send.mock.lastCall![1].details.format).toBe('png');
  });
});
