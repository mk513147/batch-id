import type { Batch, Crop } from '@batch-id/contracts';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toPixels } from '../src/features/photos/CustomSizeForm.tsx';
import { formatPhotos } from '../src/lib/format.ts';
import { PhotoError } from '../src/processing/photo-file.ts';
import { analysed, processing, remover, resetProcessing } from './fake-processor.ts';
import { account, answer, batchOf, choose, click, fileOf, photoOf, plan, PRESETS, printOf, renderAt, saveReplies, stubApi, stubPreviews, type, type Reply } from './support.tsx';

vi.mock('../src/processing/background-remover.ts', async (original) => ({ ...(await original<object>()), ...(await import('./fake-processor.ts')).fakeRemoverModule }));
vi.mock('../src/processing/photo-processor.ts', async () => (await import('./fake-processor.ts')).fakeModule);

const FRAME_HEIGHT = 500;
beforeEach(() => {
  resetProcessing();
  stubPreviews();
  // jsdom does no layout and has no pointer capture.
  Element.prototype.setPointerCapture = () => undefined;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, FRAME_HEIGHT));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Replies = Parameters<typeof stubApi>[0];
const batchPath = (batch: Batch) => `/api/batches/${batch.id}`;

function open(path: string, batch: Batch, replies: Replies = {}) {
  const calls = stubApi({
    'GET /api/account': { data: account },
    'GET /api/presets': { data: PRESETS },
    [`GET ${batchPath(batch)}`]: { data: batch },
    ...replies,
  });
  const router = renderAt(path);
  const sent = (route: string) => calls.filter((call) => call.route === route).map((call) => call.body);
  return { calls, router, sent };
}

/** Adds photos to a new batch and prepares them. */
async function prepare(seeds: number[], replies: Replies = {}) {
  const batch = batchOf([], { preset: null });
  const opened = open(`/batches/${batch.id}`, batch, { ...saveReplies(batch, seeds), ...replies });
  await screen.findByRole('heading', { name: 'Add photos' });
  // There is nothing to delete yet.
  expect(screen.queryByRole('button', { name: 'Delete now' })).toBeNull();
  choose(...seeds.map((seed) => fileOf(seed)));
  fireEvent.click(await screen.findByRole('button', { name: `Prepare ${formatPhotos(seeds.length)}` }));
  await screen.findByRole('heading', { name: 'Your photos' });
  await waitFor(() => expect(screen.queryByText('Preparing your photos…')).toBeNull());
  return { ...opened, batch };
}

describe('crop editor', () => {
  async function openEditor(seeds = [1], replies: Replies = {}, name = `Edit ${seeds[0]}.png`) {
    const opened = await prepare(seeds, replies);
    fireEvent.click(await screen.findByRole('link', { name }));
    return { ...opened, stage: await screen.findByRole('application') };
  }

  /** Edits with `change`, saves the batch, and returns the crop used for the finished photo. */
  async function savedAfter(change: (stage: HTMLElement) => void): Promise<Crop> {
    const { stage } = await openEditor();
    change(stage);
    click('Done');
    fireEvent.click(await screen.findByRole('button', { name: 'Save 1 photo' }));
    await waitFor(() => expect(processing.render).toHaveBeenCalled());
    await screen.findByText('1 photo ready to download.');
    return processing.render.mock.lastCall![1];
  }
  const point = (id: number, x: number, y: number) => ({ pointerId: id, clientX: x, clientY: y });

  it('moves the crop against the dragged photo, in pixels of the original', async () => {
    const crop = await savedAfter((stage) => {
      fireEvent.pointerDown(stage, point(1, 200, 200));
      fireEvent.pointerMove(stage, point(1, 250, 180));
      fireEvent.pointerUp(stage, point(1, 250, 180));
      fireEvent.pointerMove(stage, point(1, 400, 400));
    });
    // The crop of 1000 pixels fills a frame of 500, so every screen pixel counts for two.
    expect(crop).toMatchObject({ centreX: 900, centreY: 1540, height: 1000, angle: 0 });
  });

  it('zooms with the wheel', async () => {
    const wheel = await savedAfter((stage) => fireEvent.wheel(stage, { deltaY: -500 * Math.log(1.5) }));
    expect(wheel.height).toBeCloseTo(1000 / 1.5);
  });

  it('zooms with two fingers', async () => {
    const pinch = await savedAfter((stage) => {
      fireEvent.pointerDown(stage, point(1, 150, 200));
      fireEvent.pointerDown(stage, point(2, 250, 200));
      fireEvent.pointerMove(stage, point(1, 125, 200));
      fireEvent.pointerMove(stage, point(2, 275, 200));
    });
    expect(pinch.height).toBeCloseTo(1000 / 1.5);
    // The point between the fingers, 50 above the middle of the frame, stays where it was.
    expect(pinch.centreX).toBeCloseTo(1000);
    expect(pinch.centreY).toBeCloseTo(1500 - 100 + 100 / 1.5);
  });

  it('zooms with the slider', async () => {
    expect((await savedAfter(() => type('Zoom', '0'))).height).toBeCloseTo((2000 * 531) / 413);
  });

  it('zooms and moves with the keyboard', async () => {
    const keys = await savedAfter((stage) => {
      fireEvent.keyDown(stage, { key: '+' });
      fireEvent.keyDown(stage, { key: 'ArrowRight' });
    });
    expect(keys.height).toBeCloseTo(1000 / 1.05);
    expect(keys.centreX).toBeLessThan(1000);
  });

  it('turns the photo, and gives back the size lost on the way', async () => {
    const crop = await savedAfter(() => {
      type('Zoom', '0');
      type('Tilt: 0.0°', '10');
      const report = () => screen.getByText(/This crop/).textContent;
      expect(report()).not.toContain('This crop 2000');
      type('Tilt: 10.0°', '0');
      expect(report()).toContain('This crop 2000 × 2571 pixels');
      click('Turn right');
      type('Tilt: 0.0°', '5');
    });
    expect(crop.angle).toBeCloseTo(-95);
  });

  it('never lets the crop leave the photo', async () => {
    const crop = await savedAfter((stage) => {
      fireEvent.pointerDown(stage, point(1, 0, 0));
      fireEvent.pointerMove(stage, point(1, 9000, 9000));
    });
    expect(crop.centreX).toBeCloseTo((1000 * 413) / 531 / 2);
    expect(crop.centreY).toBeCloseTo(500);
  });

  it('continues with the next photo that needs a look', async () => {
    processing.analyse.mockImplementation(async (file, rules) =>
      analysed(rules, (file as File).name === '3.png' ? { flags: ['blurry'] } : {}),
    );
    const { router } = await openEditor([1, 2, 3]);
    click('Done, check next');
    expect(await screen.findByRole('heading', { name: '3.png' })).toBeTruthy();
    expect(screen.getByText('Check: Blurry')).toBeTruthy();
    expect(router.state.location.pathname).toContain(printOf(3));
    click('Done');
    expect(await screen.findByText('3 ready, 0 to check, 0 failed')).toBeTruthy();
  });

  it('resets to the automatic crop', async () => {
    const { stage } = await openEditor();
    fireEvent.keyDown(stage, { key: '+' });
    expect(screen.queryByText(/This crop 778 × 1000/)).toBeNull();
    click('Reset to automatic crop');
    expect(screen.getByText(/This crop 778 × 1000/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reset to automatic crop' }).disabled).toBe(true);
  });

  it('looks for the face again inside the chosen frame', async () => {
    processing.analyse.mockImplementationOnce(async (_file, rules) => analysed(rules, { face: null, faceCount: 0, flags: ['no_face'] }));
    const { stage } = await openEditor();
    expect(screen.getByText('Check: No face found')).toBeTruthy();
    fireEvent.keyDown(stage, { key: '+' });
    processing.analyse.mockImplementationOnce(async (_file, rules) => {
      const { crop } = analysed(rules);
      return analysed(rules, { crop: { ...crop, width: (800 * 413) / 531, height: 800 } });
    });
    click('Find the face in this frame');
    expect(await screen.findByText(/This crop 622 × 800/)).toBeTruthy();
    expect(screen.queryByText(/^Check:/)).toBeNull();
    expect(processing.analyse.mock.lastCall![2]!.area!.height).toBeCloseTo(1000 / 1.05);
  });

  it('shows a failure and keeps the crop', async () => {
    const { stage } = await openEditor();
    fireEvent.keyDown(stage, { key: '+' });
    const before = screen.getByText(/This crop/).textContent;
    processing.analyse.mockRejectedValue(new PhotoError('failed'));
    click('Find the face in this frame');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/This crop/).textContent).toBe(before);
  });

  it('leaves a photo out and brings it back', async () => {
    await openEditor([1, 2]);
    click('Leave this photo out');
    fireEvent.click(await screen.findByRole('link', { name: 'All photos' }));
    expect(await screen.findByText('1 ready, 0 to check, 0 failed, 1 left out')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save 1 photo' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Edit 1.png' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Bring it back' }));
    expect(await screen.findByRole('application')).toBeTruthy();
  });

  it('applies the crop to all photos after asking', async () => {
    const { stage } = await openEditor([1, 2]);
    fireEvent.keyDown(stage, { key: '+' });
    const wanted = screen.getByText(/This crop/).textContent;
    click('Apply to all photos');
    await answer('Cancel');
    click('Apply to all photos');
    await answer('Replace their crops');
    fireEvent.click(screen.getByRole('link', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: '2.png' })).toBeTruthy();
    expect(screen.getByText(/This crop/).textContent).toBe(wanted);
  });

  it('asks before losing changes', async () => {
    const { stage } = await openEditor([1, 2]);
    // Going to another photo of the batch loses nothing by itself.
    fireEvent.click(screen.getByRole('link', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: '2.png' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Previous' }));
    await screen.findByRole('heading', { name: '1.png' });
    expect(stage.isConnected).toBe(false);
    fireEvent.keyDown(screen.getByRole('application'), { key: '+' });
    fireEvent.click(screen.getByRole('link', { name: 'Next' }));
    await answer('Keep editing');
    expect(screen.getByRole('heading', { name: '1.png' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Next' }));
    await answer('Leave without saving');
    expect(await screen.findByRole('heading', { name: '2.png' })).toBeTruthy();
  });

  it('separates original, crop and final size, and warns about too few pixels', async () => {
    await openEditor();
    expect(screen.getByText(/Original 2000 × 3000 pixels. This crop 778 × 1000 pixels. Final photo 413 × 531 pixels./)).toBeTruthy();
    expect(screen.getByText(/It prints at 35 × 45 mm at 300 DPI/)).toBeTruthy();
    expect(screen.queryByText(/fewer pixels/)).toBeNull();
    type('Zoom', '3');
    expect(screen.getByText(/fewer pixels than the final photo/)).toBeTruthy();
  });
});

describe('adjusting in the grid', () => {
  const picture = (name = '1.png') => screen.getByRole('link', { name: `Edit ${name}` });
  async function saved(): Promise<Crop> {
    click('Save 1 photo');
    await screen.findByText('1 photo ready to download.');
    return processing.render.mock.lastCall![1];
  }
  const mouse = (x: number, y: number) => ({ pointerId: 1, button: 0, pointerType: 'mouse', clientX: x, clientY: y });
  function drag(target: HTMLElement, x: number, y: number) {
    fireEvent.pointerDown(target, mouse(200, 200));
    fireEvent.pointerMove(target, mouse(200 + x, 200 + y));
    fireEvent.pointerUp(target, mouse(200 + x, 200 + y));
    fireEvent.click(target, { detail: 1 });
  }

  it('moves a photo by dragging, without opening it', async () => {
    const { router, batch } = await prepare([1]);
    drag(picture(), 50, -20);
    expect(router.state.location.pathname).toBe(`/batches/${batch.id}`);
    expect(await saved()).toMatchObject({ centreX: 900, centreY: 1540, height: 1000, angle: 0 });
  });

  it('still opens the editor with a click', async () => {
    await prepare([1]);
    drag(picture(), 1, 1);
    expect(await screen.findByRole('application')).toBeTruthy();
    expect(screen.getByText(/This crop 778 × 1000/)).toBeTruthy();
  });

  it('tilts, zooms and turns, and gives back the size lost on the way', async () => {
    await prepare([1]);
    type('Zoom 1.png', '0');
    type('Tilt 1.png', '10');
    type('Tilt 1.png', '0');
    click('Turn 1.png right');
    click('Turn 1.png left');
    type('Tilt 1.png', '5');
    type('Tilt 1.png', '0');
    const crop = await saved();
    expect(crop.height).toBeCloseTo((2000 * 531) / 413);
    expect(crop.angle).toBeCloseTo(0);
  });

  it('resets to the automatic crop', async () => {
    await prepare([1]);
    const reset = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Reset 1.png to the automatic crop' });
    expect(reset().disabled).toBe(true);
    type('Tilt 1.png', '7');
    expect(screen.getByLabelText('Tilt 1.png').getAttribute('aria-valuetext')).toBe('7.0°');
    fireEvent.click(reset());
    expect(screen.getByLabelText('Tilt 1.png').getAttribute('aria-valuetext')).toBe('0.0°');
    expect(await saved()).toMatchObject({ centreX: 1000, centreY: 1500, height: 1000, angle: 0 });
  });

  it('marks photos as checked, but keeps an adjusted one in the filtered view', async () => {
    processing.analyse.mockImplementation(async (file, rules) =>
      analysed(rules, (file as File).name === '3.png' ? {} : { flags: ['blurry'] }),
    );
    await prepare([1, 2, 3]);
    fireEvent.click(screen.getByRole('button', { name: /^To check/ }));
    expect(screen.queryByRole('link', { name: 'Edit 3.png' })).toBeNull();
    type('Tilt 1.png', '3');
    expect(screen.getByText('2 ready, 1 to check, 0 failed')).toBeTruthy();
    expect(picture()).toBeTruthy();
    click('Mark 2.png as checked');
    expect(screen.getByText('3 ready, 0 to check, 0 failed')).toBeTruthy();
    expect(picture()).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Edit 2.png' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^All/ }));
    expect(screen.getByRole('link', { name: 'Edit 3.png' })).toBeTruthy();
  });

  it('leaves a photo out and brings it back', async () => {
    await prepare([1, 2]);
    type('Tilt 1.png', '4');
    click('Leave 1.png out');
    expect(await screen.findByText('1 ready, 0 to check, 0 failed, 1 left out')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save 1 photo' })).toBeTruthy();
    expect(screen.queryByLabelText('Tilt 1.png')).toBeNull();
    click('Bring 1.png back');
    expect(screen.getByRole('button', { name: 'Save 2 photos' })).toBeTruthy();
    expect(screen.getByLabelText('Tilt 1.png').getAttribute('aria-valuetext')).toBe('4.0°');
  });

  it('says why a saved photo could not be left out', async () => {
    const { batch } = await prepare([1]);
    await saved();
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    click('Leave 1.png out');
    expect((await screen.findByRole('alert')).textContent).toBe('Could not reach the service. Check your connection.');
    expect(screen.getByRole('link', { name: 'Edit 1.png' }).getAttribute('href')).toContain(batch.id);
  });

  it('shows changes made in the editor', async () => {
    await prepare([1]);
    type('Tilt 1.png', '3');
    fireEvent.click(screen.getByRole('link', { name: 'Open 1.png in the editor' }));
    await screen.findByRole('application');
    type('Tilt: 3.0°', '8');
    click('Done');
    expect((await screen.findByLabelText('Tilt 1.png')).getAttribute('aria-valuetext')).toBe('8.0°');
  });
});

describe('a photo saved earlier', () => {
  const saved = photoOf({ name: '1.png', fingerprint: printOf(1), crop: { centreX: 1000, centreY: 1500, width: (800 * 413) / 531, height: 800, angle: 0 } });
  const batch = batchOf([saved]);
  const path = `/batches/${batch.id}/photos/${saved.fingerprint}`;

  it('is shown as it was saved, and opens with its crop when the original is chosen again', async () => {
    open(path, batch);
    expect((await screen.findByRole('img', { name: '1.png' })).getAttribute('src')).toBe(`${batchPath(batch)}/photos/${saved.id}/output`);
    choose(fileOf(1, 'renamed.png'));
    expect(await screen.findByRole('application')).toBeTruthy();
    expect(screen.getByText(/This crop 622 × 800/)).toBeTruthy();
  });

  it('says so when another file is chosen', async () => {
    open(path, batch);
    await screen.findByRole('img', { name: '1.png' });
    choose(new File(['text'], 'notes.txt'));
    expect(await screen.findByText('Not a JPEG, PNG or WebP photo')).toBeTruthy();
  });

  it('is loaded once more after renewing the session', async () => {
    const { calls } = open(path, batch);
    const image = await screen.findByRole('img', { name: '1.png' });
    const before = calls.length;
    fireEvent.error(image);
    await waitFor(() => expect(screen.getByRole('img', { name: '1.png' }).getAttribute('src')).toContain('?again'));
    expect(calls.slice(before).map((call) => call.route)).toEqual(['GET /api/account']);
    fireEvent.error(screen.getByRole('img', { name: '1.png' }));
    expect(await screen.findByText('Photo not available')).toBeTruthy();
  });

  it('can be left out without its original', async () => {
    const { sent } = open(path, batch, {
      [`DELETE ${batchPath(batch)}/photos/${saved.id}/output`]: { data: { ...saved, status: 'skipped', output: null } },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Leave this photo out' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Download this photo' })).toBeNull());
    expect(sent(`DELETE ${batchPath(batch)}/photos/${saved.id}/output`)).toHaveLength(1);
  });
});

describe('finished photos', () => {
  it('leaves small photos out unless the user asks to enlarge them', async () => {
    processing.analyse.mockImplementationOnce(async (_file, rules) => {
      const { crop } = analysed(rules);
      return analysed(rules, { crop: { ...crop, width: (400 * 413) / 531, height: 400 }, flags: ['low_resolution'] });
    });
    await prepare([1, 2], {
      'GET /api/account': { data: { ...account, plan: plan('pro', { outputFormats: ['jpeg', 'png'] }) } },
    });
    expect(screen.getByRole('button', { name: 'Save 1 photo' })).toBeTruthy();
    expect(screen.getByText('Check: Too few pixels for this photo size')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Also make 1 photo with too few pixels/ }));
    expect(screen.getByText('1 photo not checked yet. The crop shown will be used.')).toBeTruthy();
    type('File format', 'png');
    click('Save 2 photos');
    expect(await screen.findByText('2 photos ready to download.')).toBeTruthy();
    expect(processing.render.mock.calls.map(([, , output]) => output)).toEqual(
      Array.from({ length: 2 }, () => ({ width: 413, height: 531, dpi: 300, format: 'png' })),
    );
  });

  it('explains when saving stops, and saves the rest later', async () => {
    let full = true;
    const batch = batchOf([], { preset: null });
    const working = saveReplies(batch, [1]);
    const route = `PUT ${batchPath(batch)}/photos/${printOf(1)}`;
    const save = working[route] as (init: RequestInit) => Reply;
    await prepare([1], {
      [route]: (init) => (full ? { status: 409, code: 'MONTH_LIMIT', message: 'You have no photos left this month.' } : save(init)),
    });
    click('Save 1 photo');
    expect((await screen.findByRole('alert')).textContent).toBe('You have no photos left this month.');
    full = false;
    fireEvent.click(await screen.findByRole('button', { name: 'Save 1 photo' }));
    expect(await screen.findByText('1 photo ready to download.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('are offered for download', async () => {
    const batch = batchOf([photoOf(), photoOf({ name: 'gone.jpg', status: 'ready', crop: null, output: null })]);
    open(`/batches/${batch.id}`, batch);
    const link = await screen.findByRole('link', { name: 'Download me.jpg' });
    expect(link.getAttribute('href')).toBe(`${batchPath(batch)}/photos/${batch.photos[0]!.id}/output`);
    expect(link.textContent).toBe('Download JPEG (82 KB)');
    expect(screen.getByText('Not saved. Choose its original again')).toBeTruthy();
    expect(screen.queryByLabelText('File format')).toBeNull();
  });
});

describe('photo sizes', () => {
  it('crops all photos again after asking', async () => {
    const { sent, batch } = await prepare([1]);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Change size' });
    expect(button.disabled).toBe(true);
    type('Photo size', PRESETS[1]!.id);
    click('Change size');
    await answer('Change size');
    expect(await screen.findByText('Change the photo size: 2 × 2 in')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Save 1 photo' }));
    await screen.findByText('1 photo ready to download.');
    expect(sent(`PUT ${batchPath(batch)}/size`)).toEqual([{ presetId: PRESETS[1]!.id }]);
  });

  it('warns about saved photos whose originals are not open', async () => {
    const batch = batchOf([photoOf()]);
    open(`/batches/${batch.id}`, batch);
    await screen.findByRole('button', { name: 'Change size' });
    type('Photo size', PRESETS[1]!.id);
    click('Change size');
    expect(await screen.findByText(/The originals of 1 photo are not open here/)).toBeTruthy();
    await answer('Cancel');
    expect(screen.getByText('Change the photo size: 35 × 45 mm')).toBeTruthy();
  });

  it('adds a size in millimetres and removes it again', async () => {
    const batch = batchOf([photoOf()]);
    const own = { ...PRESETS[0]!, id: '00000000-0000-4000-8000-000000000009', name: 'Badge', width: 354, height: 472, own: true };
    const { sent } = open(`/batches/${batch.id}`, batch, {
      'POST /api/presets': { data: own },
      [`DELETE /api/presets/${own.id}`]: { data: PRESETS },
    });
    await screen.findByRole('button', { name: 'Add size' });
    type('Name, for example Student ID', 'Badge');
    type('Width', '1');
    type('Height', '40');
    click('Add size');
    expect((await screen.findByRole('alert')).textContent).toBe('Each side must be between 50 and 6000 pixels.');
    type('Width', '30');
    click('Add size');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove this size' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove this size' })).toBeNull());
    expect(sent('POST /api/presets')).toEqual([{ name: 'Badge', width: 354, height: 472, dpi: 300, eyeLine: 0.42, headHeight: 0.6 }]);
  });

  it('converts lengths to pixels', () => {
    expect([toPixels(35, 'mm', 300), toPixels(2, 'in', 300), toPixels(413, 'px', 300)]).toEqual([413, 600, 413]);
  });
});

describe('new backgrounds', () => {
  const chooseBackground = async (name: string) => {
    fireEvent.click(await screen.findByText(/^Change the background/));
    fireEvent.click(await screen.findByRole('radio', { name }));
  };

  it('offers white on the Free plan, and lets a photo keep its own', async () => {
    await prepare([1, 2]);
    await chooseBackground('White');
    expect((await screen.findByRole<HTMLInputElement>('radio', { name: 'Blue' })).disabled).toBe(true);
    await waitFor(() => expect(screen.queryByText(/^Removing backgrounds/)).toBeNull());
    expect(remover.cut).toHaveBeenCalledTimes(2);
    expect(screen.getAllByRole('link', { name: 'Improve cutout (paid plans)' })).toHaveLength(2);
    const ofPhoto = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name: `${name} background for 1.png` });
    expect(screen.queryByRole('radio', { name: 'Red background for 1.png' })).toBeNull();
    fireEvent.click(ofPhoto('Original'));
    await waitFor(() => expect(ofPhoto('Original').checked).toBe(true));
    fireEvent.click(ofPhoto('White'));
    await waitFor(() => expect(ofPhoto('White').checked).toBe(true));
  });

  it('gives one photo another colour, and all of them the same again', async () => {
    const paid = plan('pro', { maxBackgroundsPerPeriod: null, fullBackgrounds: true, singleBackgrounds: true, outputFormats: ['jpeg', 'png'] });
    await prepare([1, 2], { 'GET /api/account': { data: { ...account, plan: paid } } });
    await chooseBackground('White');
    const isRed = () => screen.getByRole<HTMLInputElement>('radio', { name: 'Red background for 2.png' }).checked;
    fireEvent.click(screen.getByRole('radio', { name: 'Red background for 2.png' }));
    expect(await screen.findByText(/^1 photo with a different background/)).toBeTruthy();
    expect(isRed()).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'White background for 1.png' }).checked).toBe(true);
    click('Use this background for all photos');
    await waitFor(() => expect(isRed()).toBe(false));
  });

  it('asks before downloading the larger model, then improves the marked photo', async () => {
    remover.cut.mockImplementationOnce(async () => ({ mask: new Blob(['m']), preview: new Blob(['p']), faceKept: 0.2 }));
    const paid = plan('basic', { maxBackgroundsPerPeriod: null, fullBackgrounds: true, outputFormats: ['jpeg', 'png'] });
    await prepare([1, 2], { 'GET /api/account': { data: { ...account, plan: paid } } });
    await chooseBackground('Blue');
    expect(await screen.findByText('Check: A part of the person may be missing')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Improve 1 photo' }));
    expect(remover.cut).toHaveBeenCalledTimes(2);
    fireEvent.click(await screen.findByRole('button', { name: 'Download and improve' }));
    await waitFor(() => expect(remover.cut.mock.lastCall![0].model).toBe('large'));
    await waitFor(() => expect(screen.queryByText(/may be missing/)).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Use the standard cutout for 1.png' }));
    await waitFor(() => expect(remover.cut.mock.lastCall![0].model).toBe('small'));
    expect(screen.getByRole('button', { name: 'Improve the cutout of 1.png' })).toBeTruthy();
  });
});
