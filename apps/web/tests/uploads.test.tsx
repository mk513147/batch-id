import { File as NodeFile } from 'node:buffer';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeZip } from './make-zip.ts';
import { analysed, fakeModule, processing, resetProcessing } from './fake-processor.ts';
import { account, answer, batchOf, choose, click, fileOf, ok, PRESETS, renderAt, saveReplies, signedOut, stubApi, png, stubPreviews } from './support.tsx';

vi.mock('../src/processing/background-remover.ts', async (original) => ({ ...(await original<object>()), ...(await import('./fake-processor.ts')).fakeRemoverModule }));
vi.mock('../src/processing/photo-processor.ts', async () => (await import('./fake-processor.ts')).fakeModule);

beforeEach(() => {
  resetProcessing();
  stubPreviews();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const batch = batchOf([], { preset: null });
const path = `/batches/${batch.id}`;

async function openBatch(extra: Parameters<typeof stubApi>[0] = {}) {
  const calls = stubApi({
    'GET /api/account': { data: account },
    'GET /api/presets': { data: PRESETS },
    'GET /api/plans': { data: [account.plan] },
    [`GET /api${path}`]: { data: batch },
    ...saveReplies(batch, [1, 2]),
    ...extra,
  });
  const router = renderAt(path);
  await screen.findByRole('heading', { name: 'Add photos' });
  return { calls, router };
}

const counts = () => screen.getByText(/not added$/, { selector: 'p' }).textContent;
const reload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
/** Holds the next photo until it is released. */
function hold() {
  let release = () => {};
  processing.analyse.mockImplementationOnce(async (_file, rules) => {
    await new Promise<void>((resolve) => (release = resolve));
    return analysed(rules);
  });
  return () => release();
}

describe('adding photos', () => {
  it('starts a batch from the dashboard', async () => {
    stubApi({
      'GET /api/account': { data: account },
      'POST /api/batches': { data: batch },
      'GET /api/batches': { data: { batches: [], next: null } },
    });
    const router = renderAt('/dashboard');
    await screen.findByText('35 left');
    click('Add photos');
    await waitFor(() => expect(router.state.location.pathname).toBe(path));
  });

  it('checks files on this computer and sends nothing', async () => {
    const { calls } = await openBatch();
    choose(fileOf(1), new File(['text'], 'notes.txt'), fileOf(1, 'copy.png'));
    await waitFor(() => expect(counts()).toBe('1 added, 2 not added'));
    expect(screen.getByText('Not a JPEG, PNG or WebP photo')).toBeTruthy();
    expect(screen.getByText('Already in this batch')).toBeTruthy();
    expect(calls.every((call) => call.route.startsWith('GET'))).toBe(true);
    click('Remove 1.png');
    click('Dismiss notes.txt');
    expect(counts()).toBe('0 added, 1 not added');
    expect(screen.queryByRole('button', { name: /^Prepare/ })).toBeNull();
  });

  it('opens a ZIP and lists what was left out of it', async () => {
    await openBatch();
    const entry = (name: string, content: Uint8Array) => ({ name, content: Buffer.from(content) });
    const zip = makeZip([entry('1.png', png(1)), entry('notes.txt', Buffer.from('text')), entry('2.png', png(2))]);
    // jsdom's own files cannot be read as streams.
    choose(new NodeFile([new Uint8Array(zip)], 'photos.zip') as unknown as File);
    expect(await screen.findByText('2 photos added')).toBeTruthy();
    expect(screen.getByText('notes.txt: Not a JPEG, PNG or WebP photo')).toBeTruthy();
    expect(counts()).toBe('2 added, 1 not added');
  });

  it('explains a batch that does not exist', async () => {
    stubApi({
      'GET /api/account': { data: account },
      [`GET /api${path}`]: { status: 404, code: 'NOT_FOUND', message: 'This batch does not exist.' },
    });
    renderAt(path);
    expect((await screen.findByRole('alert')).textContent).toBe('This batch does not exist.');
  });

  it('asks for a newer browser when this one cannot prepare photos', async () => {
    fakeModule.canProcessPhotos.mockReturnValue(false);
    await openBatch();
    expect(screen.getByRole('alert').textContent).toContain('This browser is too old');
    expect(screen.queryByLabelText('Photos or ZIP files')).toBeNull();
    fakeModule.canProcessPhotos.mockReturnValue(true);
  });
});

describe('the loading screen', () => {
  it('shows progress and warns about closing the tab', async () => {
    document.title = 'Batch ID';
    await openBatch();
    choose(fileOf(1), fileOf(2));
    const release = hold();
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare 2 photos' }));
    const dialog = await screen.findByRole('dialog', { name: 'Preparing your photos…' });
    expect(dialog.textContent).toContain('Keep this tab open until we finish. Closing it will lose your progress.');
    expect(await screen.findByText('1 of 2 photos')).toBeTruthy();
    expect(document.title).toBe('50% Preparing your photos…');
    expect(reload()).toBe(false);
    release();
    expect(await screen.findByText('2 ready, 0 to check, 0 failed')).toBeTruthy();
    expect(document.title).toBe('Batch ID');
    click('Save 2 photos');
    expect(await screen.findByRole('dialog', { name: 'Saving your photos…' })).toBeTruthy();
    expect(await screen.findByText('2 photos ready to download.')).toBeTruthy();
    expect(reload()).toBe(true);
  });

  it('can be cancelled, and the rest prepared later', async () => {
    await openBatch();
    choose(fileOf(1), fileOf(2));
    const release = hold();
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare 2 photos' }));
    await screen.findByText('1 of 2 photos');
    click('Cancel');
    release();
    expect(await screen.findByText('1 photo not prepared yet.')).toBeTruthy();
    click('Prepare 1 photo');
    expect(await screen.findByText('2 ready, 0 to check, 0 failed')).toBeTruthy();
  });

  it('prepares photos added later at once', async () => {
    await openBatch();
    choose(fileOf(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare 1 photo' }));
    await screen.findByText('1 ready, 0 to check, 0 failed');
    choose(fileOf(2));
    expect(await screen.findByText('2 ready, 0 to check, 0 failed')).toBeTruthy();
  });
});

describe('leaving a batch', () => {
  async function withUnsaved(extra: Parameters<typeof stubApi>[0] = {}) {
    const opened = await openBatch(extra);
    choose(fileOf(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Prepare 1 photo' }));
    await screen.findByText('1 ready, 0 to check, 0 failed');
    return opened;
  }

  it('asks while photos are not saved, but not afterwards', async () => {
    const { router } = await withUnsaved();
    expect(reload()).toBe(false);
    fireEvent.click(screen.getByRole('link', { name: 'Plans' }));
    await answer('Stay here');
    expect(router.state.location.pathname).toBe(path);
    click('Save 1 photo');
    await screen.findByText('1 photo ready to download.');
    fireEvent.click(screen.getByRole('link', { name: 'Plans' }));
    expect(await screen.findByRole('heading', { name: 'Plans' })).toBeTruthy();
    expect(processing.stop).toHaveBeenCalled();
  });

  it('asks before signing out', async () => {
    const { calls, router } = await withUnsaved({ 'POST /api/auth/sign-out': ok('signed_out') });
    click('Sign out');
    await answer('Stay here');
    expect(calls.some((call) => call.route === 'POST /api/auth/sign-out')).toBe(false);
    click('Sign out');
    await answer('Leave without saving');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps unsaved photos when the session ends', async () => {
    let ended = false;
    const { router } = await withUnsaved({ 'GET /api/account': () => (ended ? signedOut : { data: account }) });
    ended = true;
    // Returning to the tab after a minute loads the account again.
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    window.dispatchEvent(new Event('visibilitychange'));
    expect((await screen.findByRole('alert')).textContent).toContain('You have been signed out. Your photos are still here.');
    vi.restoreAllMocks();
    expect(router.state.location.pathname).toBe(path);
    expect(screen.getByRole('link', { name: 'Edit 1.png' })).toBeTruthy();
  });
});
