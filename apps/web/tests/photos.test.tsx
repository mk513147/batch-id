import type { Batch, CropEdit, Photo } from '@batch-id/contracts';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toPixels } from '../src/features/photos/CustomSizeForm.tsx';
import { account, batchOf, click, photoOf, plan, PRESETS, renderAt, stubApi, type, type Reply } from './support.tsx';

const FRAME_HEIGHT = 500;
beforeEach(() => {
  // jsdom does no layout and has no pointer capture.
  Element.prototype.setPointerCapture = () => undefined;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, FRAME_HEIGHT));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Replies = Record<string, Reply | (() => Reply)>;
const batchPath = (batch: Batch) => `/api/batches/${batch.id}`;
const photoPath = (batch: Batch, photo: Photo) => `${batchPath(batch)}/photos/${photo.id}`;
const answer = (yes: boolean) => vi.spyOn(window, 'confirm').mockReturnValue(yes);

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

describe('crop editor', () => {
  async function openEditor(photos: Photo[], replies: (batch: Batch) => Replies = () => ({}), index = 0) {
    const batch = batchOf(photos);
    const photo = photos[index]!;
    const opened = open(`/batches/${batch.id}/photos/${photo.id}`, batch, replies(batch));
    const stage = await screen.findByRole('application');
    return { ...opened, batch, photo, stage };
  }
  const saves = (photo: Photo) => (batch: Batch) => ({
    [`PUT ${photoPath(batch, photo)}/crop`]: { data: { ...photo, status: 'ready' as const, edited: true } },
  });

  /** Edits with `change`, saves, and returns the crop that was sent. */
  async function savedAfter(change: (stage: HTMLElement) => void, photo = photoOf()) {
    const { stage, batch, sent } = await openEditor([photo], saves(photo));
    change(stage);
    click('Save');
    await waitFor(() => expect(sent(`PUT ${photoPath(batch, photo)}/crop`)).toHaveLength(1));
    return (sent(`PUT ${photoPath(batch, photo)}/crop`)[0] as { crop: CropEdit }).crop;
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

  it('zooms with the wheel, two fingers, the slider and the keyboard', async () => {
    const wheel = await savedAfter((stage) => fireEvent.wheel(stage, { deltaY: -500 * Math.LN2 }));
    expect(wheel.height).toBeCloseTo(500);
    cleanup();
    const pinch = await savedAfter((stage) => {
      fireEvent.pointerDown(stage, point(1, 150, 200));
      fireEvent.pointerDown(stage, point(2, 250, 200));
      fireEvent.pointerMove(stage, point(1, 100, 200));
      fireEvent.pointerMove(stage, point(2, 300, 200));
    });
    expect(pinch.height).toBeCloseTo(500);
    // The point between the fingers, 50 above the middle of the frame, stays where it was.
    expect(pinch.centreX).toBeCloseTo(1000);
    expect(pinch.centreY).toBeCloseTo(1450);
    cleanup();
    expect((await savedAfter(() => type('Zoom', '0'))).height).toBeCloseTo((2000 * 531) / 413);
    cleanup();
    const keys = await savedAfter((stage) => {
      fireEvent.keyDown(stage, { key: '+' });
      fireEvent.keyDown(stage, { key: 'ArrowRight' });
    });
    expect(keys.height).toBeCloseTo(1000 / 1.05);
    expect(keys.centreX).toBeLessThan(1000);
  });

  it('turns the photo, and gives back the size lost on the way', async () => {
    const wide = photoOf({ crop: { centreX: 1000, centreY: 1500, width: 2000, height: (2000 * 531) / 413, angle: 0 } });
    const { stage, batch, sent } = await openEditor([wide], saves(wide));
    expect(stage).toBeTruthy();
    type('Tilt: 0.0°', '10');
    const report = () => screen.getByText(/This crop/).textContent;
    expect(report()).not.toContain('This crop 2000');
    type('Tilt: 10.0°', '0');
    expect(report()).toContain('This crop 2000 × 2571 pixels');
    click('Turn right');
    type('Tilt: 0.0°', '5');
    click('Save');
    const route = `PUT ${photoPath(batch, wide)}/crop`;
    await waitFor(() => expect(sent(route)).toHaveLength(1));
    expect((sent(route)[0] as { crop: CropEdit }).crop.angle).toBeCloseTo(-95);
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
    const photos = [photoOf(), photoOf({ name: 'fine.jpg' }), photoOf({ name: 'check.jpg', status: 'needs_review', flags: ['blurry'] })];
    const { router } = await openEditor(photos, saves(photos[0]!));
    click('Save and check next');
    expect(await screen.findByRole('heading', { name: 'check.jpg' })).toBeTruthy();
    expect(screen.getByText('Check: Blurry')).toBeTruthy();
    expect(router.state.location.pathname).toContain(photos[2]!.id);
  });

  it('resets to the automatic crop', async () => {
    const photo = photoOf({ edited: true });
    const automatic = { ...photo, edited: false, crop: { ...photo.crop!, width: (800 * 413) / 531, height: 800 } };
    const { batch, sent } = await openEditor([photo], (batch) => ({ [`DELETE ${photoPath(batch, photo)}/crop`]: { data: automatic } }));
    click('Reset to automatic crop');
    expect(await screen.findByText(/This crop 622 × 800/)).toBeTruthy();
    expect(sent(`DELETE ${photoPath(batch, photo)}/crop`)).toHaveLength(1);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Reset to automatic crop' }).disabled).toBe(true);
  });

  it('looks for the face again inside the chosen frame', async () => {
    const photo = photoOf({ status: 'needs_review', flags: ['no_face'], hasFace: false });
    const { stage, batch, sent } = await openEditor([photo], (batch) => ({
      [`POST ${photoPath(batch, photo)}/align`]: { data: { ...photo, status: 'processing' } },
    }));
    fireEvent.keyDown(stage, { key: '+' });
    click('Find the face in this frame');
    expect(await screen.findByText('Looking for the face…')).toBeTruthy();
    const [body] = sent(`POST ${photoPath(batch, photo)}/align`) as { crop: CropEdit }[];
    expect(body!.crop.height).toBeCloseTo(1000 / 1.05);
  });

  it('leaves a photo out and brings it back', async () => {
    const photo = photoOf();
    const { batch, sent } = await openEditor([photo], (batch) => {
      let skipped = false;
      return {
        [`PUT ${photoPath(batch, photo)}/skipped`]: () => {
          skipped = !skipped;
          return { data: { ...photo, status: skipped ? 'skipped' : 'ready' } };
        },
      };
    });
    click('Leave this photo out');
    fireEvent.click(await screen.findByRole('button', { name: 'Bring it back' }));
    expect(await screen.findByRole('application')).toBeTruthy();
    expect(sent(`PUT ${photoPath(batch, photo)}/skipped`)).toEqual([{ skipped: true }, { skipped: false }]);
  });

  it('applies the crop to all photos after asking, and shows a failure', async () => {
    const photos = [photoOf(), photoOf()];
    const { batch, stage, sent } = await openEditor(photos, (batch) => ({
      ...saves(photos[0]!)(batch),
      [`POST ${photoPath(batch, photos[0]!)}/apply-to-all`]: { status: 409, code: 'BATCH_NOT_READY', message: 'Photos are still being processed.' },
    }));
    const route = `POST ${photoPath(batch, photos[0]!)}/apply-to-all`;
    const confirm = answer(false);
    click('Apply to all photos');
    expect(sent(route)).toHaveLength(0);
    confirm.mockReturnValue(true);
    fireEvent.keyDown(stage, { key: 'ArrowUp' });
    click('Apply to all photos');
    expect((await screen.findByRole('alert')).textContent).toContain('Photos are still being processed.');
    expect(sent(`PUT ${photoPath(batch, photos[0]!)}/crop`)).toHaveLength(1);
  });

  it('asks before losing changes', async () => {
    const photos = [photoOf(), photoOf({ name: 'second.jpg' })];
    const { stage } = await openEditor(photos);
    const confirm = answer(false);
    const reload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
    expect(reload()).toBe(true);
    fireEvent.keyDown(stage, { key: '+' });
    expect(reload()).toBe(false);
    fireEvent.click(screen.getByRole('link', { name: 'Next' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('heading', { name: 'me.jpg' })).toBeTruthy();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('link', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'second.jpg' })).toBeTruthy();
  });

  it('keeps the changes when saving fails', async () => {
    const photo = photoOf();
    const { stage } = await openEditor([photo], (batch) => ({
      [`PUT ${photoPath(batch, photo)}/crop`]: { status: 500, code: 'INTERNAL', message: 'Try again.' },
    }));
    type('Zoom', '2');
    const before = screen.getByText(/This crop/).textContent;
    click('Save');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/This crop/).textContent).toBe(before);
    expect(stage.isConnected).toBe(true);
  });

  it('separates original, crop and final size, and warns about too few pixels', async () => {
    await openEditor([photoOf()]);
    expect(screen.getByText(/Original 2000 × 3000 pixels. This crop 778 × 1000 pixels. Final photo 413 × 531 pixels./)).toBeTruthy();
    expect(screen.getByText(/It prints at 35 × 45 mm at 300 DPI/)).toBeTruthy();
    expect(screen.queryByText(/fewer pixels/)).toBeNull();
    type('Zoom', '3');
    expect(screen.getByText(/fewer pixels than the final photo/)).toBeTruthy();
  });

  it('retries a preview once, after renewing the session', async () => {
    const { calls } = await openEditor([photoOf()]);
    const before = calls.length;
    fireEvent.error(screen.getByRole('img', { name: 'me.jpg' }));
    await waitFor(() => expect(screen.getByRole('img', { name: 'me.jpg' }).getAttribute('src')).toContain('?again'));
    expect(calls.slice(before).map((call) => call.route)).toEqual(['GET /api/account']);
    fireEvent.error(screen.getByRole('img', { name: 'me.jpg' }));
    expect(await screen.findByText('Preview not available')).toBeTruthy();
  });
});

describe('final photos', () => {
  const small = { centreX: 1000, centreY: 1500, width: (400 * 413) / 531, height: 400, angle: 0 };
  const show = (batch: Batch, replies: Replies = {}) => open(`/batches/${batch.id}`, batch, replies);

  it('leaves small photos out unless the user asks to enlarge them', async () => {
    const batch = batchOf([photoOf(), photoOf({ crop: small, flags: ['low_resolution'] }), photoOf({ status: 'skipped' }), photoOf({ status: 'failed', crop: null, size: null })]);
    const rendering = { status: 'rendering', format: 'png', bytes: null } as const;
    const { sent } = show(batch, {
      'GET /api/account': { data: { ...account, plan: plan('pro', { outputFormats: ['jpeg', 'png'] }) } },
      [`POST ${batchPath(batch)}/export`]: { data: { ...batch, photos: batch.photos.map((photo, i) => (i < 2 ? { ...photo, output: rendering } : photo)) } },
    });
    expect(await screen.findByRole('button', { name: 'Make 1 photo' })).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Also make 1 photo with too few pixels/ }));
    type('File format', 'png');
    click('Make 2 photos');
    expect(await screen.findByText('Making 2 photos…')).toBeTruthy();
    expect(sent(`POST ${batchPath(batch)}/export`)).toEqual([{ format: 'png', enlarge: true }]);
  });

  it('offers finished photos for download and mentions unchecked ones', async () => {
    const batch = batchOf([
      photoOf({ output: { status: 'ready', format: 'jpeg', bytes: 81_200 } }),
      photoOf({ name: 'odd.jpg', status: 'needs_review', flags: ['blurry'], output: { status: 'failed', format: 'jpeg', bytes: null } }),
    ]);
    show(batch);
    const link = await screen.findByRole('link', { name: 'Download me.jpg' });
    expect(link.getAttribute('href')).toBe(`${photoPath(batch, batch.photos[0]!)}/output`);
    expect(link.textContent).toBe('Download JPEG (82 KB)');
    expect(screen.getByText('The final photo could not be made. Try again.')).toBeTruthy();
    expect(screen.getByText('1 photo not checked yet. The crop shown will be used.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make 1 photo' })).toBeTruthy();
    expect(screen.queryByLabelText('File format')).toBeNull();
  });
});

describe('updates from the server', () => {
  it('ignores an older reply that arrives after an export', async () => {
    const batch = batchOf([photoOf()]);
    const exported = { ...batch, photos: [{ ...batch.photos[0]!, output: { status: 'rendering', format: 'jpeg', bytes: null } as const }] };
    open(`/batches/${batch.id}`, batch, { [`POST ${batchPath(batch)}/export`]: { data: exported } });
    const button = await screen.findByRole('button', { name: 'Make 1 photo' });
    const answer = globalThis.fetch;
    let release: (() => void) | undefined;
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (path === batchPath(batch)) {
        await new Promise<void>((resolve, reject) => {
          release = resolve;
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }
      return answer(path, init);
    });
    // Returning to the tab after a minute loads the batch again.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
    window.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(release).toBeDefined());
    fireEvent.click(button);
    await screen.findByText('Making 1 photo…');
    release!();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.getByText('Making 1 photo…')).toBeTruthy();
  });

  it('says so when a loaded batch can no longer be refreshed', async () => {
    let fails = false;
    const batch = batchOf([photoOf({ status: 'processing' })]);
    open(`/batches/${batch.id}`, batch, {
      [`GET ${batchPath(batch)}`]: () =>
        fails ? { status: 500, code: 'INTERNAL_ERROR', message: 'Something went wrong.' } : { data: batch },
    });
    await screen.findByText('Processing…');
    fails = true;
    expect((await screen.findByRole('alert', {}, { timeout: 4_500 })).textContent).toContain('Something went wrong.');
    expect(screen.getByText('Processing…')).toBeTruthy();
  });
});

describe('photo sizes', () => {
  it('changes the size of a processed batch', async () => {
    const batch = batchOf([photoOf()]);
    const { sent } = open(`/batches/${batch.id}`, batch, {
      [`PUT ${batchPath(batch)}/size`]: { data: { ...batch, preset: PRESETS[1]! } },
    });
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Change size' });
    expect(button.disabled).toBe(true);
    type('Photo size', PRESETS[1]!.id);
    click('Change size');
    expect(await screen.findByText('Change the photo size: 2 × 2 in')).toBeTruthy();
    expect(sent(`PUT ${batchPath(batch)}/size`)).toEqual([{ presetId: PRESETS[1]!.id }]);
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
