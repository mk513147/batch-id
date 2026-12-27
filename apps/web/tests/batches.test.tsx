import type { BatchSummary } from '@batch-id/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatTimeLeft } from '../src/lib/format.ts';
import { watchForInstallOffer } from '../src/features/pwa/install.ts';
import { account, answer, batchOf, click, photoOf, PRESETS, renderAt, signedOut, stubApi, type } from './support.tsx';

vi.mock('../src/processing/background-remover.ts', async (original) => ({ ...(await original<object>()), ...(await import('./fake-processor.ts')).fakeRemoverModule }));
vi.mock('../src/processing/photo-processor.ts', async () => (await import('./fake-processor.ts')).fakeModule);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000 + 60_000).toISOString();
const summary = (overrides: Partial<BatchSummary> = {}): BatchSummary => ({
  id: crypto.randomUUID(),
  status: 'open',
  createdAt: '2026-12-24T10:00:00Z',
  expiresAt: inHours(100),
  deletedAt: null,
  presetName: '2 × 2 in',
  photoCount: 4,
  finished: 0,
  ...overrides,
});
const page = (batches: BatchSummary[], next: string | null = null) => ({ data: { batches, next } });

describe('batch history', () => {
  it('shows progress, expiry and confirmed deletion', async () => {
    stubApi({
      'GET /api/account': { data: account },
      'GET /api/batches': page([
        summary({ expiresAt: inHours(5) }),
        summary({ finished: 3 }),
        summary({ status: 'deleting' }),
        summary({ status: 'deleted', deletedAt: '2026-12-24T12:00:00Z', photoCount: 1 }),
      ]),
    });
    renderAt('/batches');
    const items = await screen.findAllByRole('listitem');
    expect(items[0]!.textContent).toContain('No finished photos');
    expect(within(items[0]!).getByText(/5 hours left/).className).toContain('amber');
    expect(items[1]!.textContent).toContain('3 photos ready to download');
    expect(items[2]!.textContent).toContain('Deleting files…');
    expect(items[3]!.textContent).toMatch(/^1 photo.*Deleted /);
    expect(within(items[0]!).getByRole('link')).toBeTruthy();
    expect(within(items[3]!).queryByRole('link')).toBeNull();
  });

  it('loads older batches', async () => {
    const [first, second] = [summary({ photoCount: 7 }), summary({ photoCount: 8 })];
    stubApi({
      'GET /api/account': { data: account },
      'GET /api/batches': page([first], first.id),
      [`GET /api/batches?before=${first.id}`]: page([second]),
    });
    renderAt('/batches');
    fireEvent.click(await screen.findByRole('button', { name: 'Show older batches' }));
    expect(await screen.findByText(/^8 photos/)).toBeTruthy();
    expect(screen.getByText(/^7 photos/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show older batches' })).toBeNull();
  });

  it('appears on the dashboard', async () => {
    stubApi({ 'GET /api/account': { data: account }, 'GET /api/batches': page(Array.from({ length: 6 }, () => summary())) });
    renderAt('/dashboard');
    expect(await screen.findByRole('link', { name: 'All batches' })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
  });

  it('never rounds the remaining time up', () => {
    expect([0.5, 1, 47, 71].map((hours) => formatTimeLeft(inHours(hours)))).toEqual([
      'less than 1 hour left',
      '1 hour left',
      '47 hours left',
      '2 days left',
    ]);
  });
});

describe('deleting a batch', () => {
  it('asks first, then says it is deleted only once that is confirmed', async () => {
    const batch = batchOf([photoOf()]);
    const path = `/api/batches/${batch.id}`;
    const calls = stubApi({
      'GET /api/account': { data: account },
      'GET /api/presets': { data: PRESETS },
      [`GET ${path}`]: { data: batch },
      [`DELETE ${path}`]: { data: { ...batch, status: 'deleting', photos: [] } },
    });
    renderAt(`/batches/${batch.id}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete now' }));
    await answer('Keep them');
    expect(calls.some((call) => call.route.startsWith('DELETE'))).toBe(false);
    click('Delete now');
    await answer('Delete photos');
    expect(await screen.findByRole('heading', { name: 'This batch is being deleted' })).toBeTruthy();
    expect(screen.queryByText('me.jpg')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'This batch was deleted' })).toBeNull();
  });

  it('shows a failure and keeps the batch', async () => {
    const batch = batchOf([photoOf()]);
    stubApi({
      'GET /api/account': { data: account },
      'GET /api/presets': { data: PRESETS },
      [`GET /api/batches/${batch.id}`]: { data: batch },
      [`DELETE /api/batches/${batch.id}`]: { status: 503, code: 'SERVICE_UNAVAILABLE', message: 'Try again later.' },
    });
    renderAt(`/batches/${batch.id}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete now' }));
    await answer('Delete photos');
    expect((await screen.findByRole('alert')).textContent).toContain('Try again later.');
    expect(screen.getByText('me.jpg')).toBeTruthy();
  });
});

describe('downloads', () => {
  const output = { format: 'jpeg', bytes: 1000 } as const;
  const batch = batchOf([photoOf({ output }), photoOf({ name: 'two.jpg', output })]);

  it('renews the session, then downloads all photos', async () => {
    const calls = stubApi({
      'GET /api/account': { data: account },
      'GET /api/presets': { data: PRESETS },
      [`GET /api/batches/${batch.id}`]: { data: batch },
    });
    renderAt(`/batches/${batch.id}`);
    const link = await screen.findByRole('link', { name: 'Download 2 photos as a ZIP file' });
    const started = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.getAttribute('href')).toBe(`/api/batches/${batch.id}/download`);
    });
    const before = calls.length;
    fireEvent.click(link);
    await waitFor(() => expect(started).toHaveBeenCalledTimes(1));
    expect(calls.slice(before).map((call) => call.route)).toEqual(['GET /api/account']);
  });

  it('sends the user to sign in when the session has ended', async () => {
    let ended = false;
    stubApi({
      'GET /api/account': () => (ended ? signedOut : { data: account }),
      'GET /api/presets': { data: PRESETS },
      [`GET /api/batches/${batch.id}`]: { data: batch },
    });
    const router = renderAt(`/batches/${batch.id}`);
    const link = await screen.findByRole('link', { name: 'Download me.jpg' });
    const started = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    ended = true;
    fireEvent.click(link);
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(started).not.toHaveBeenCalled();
  });
});

describe('account page', () => {
  it('explains retention and changes the password', async () => {
    const calls = stubApi({ 'GET /api/account': { data: account }, 'POST /api/auth/password': { data: { status: 'password_set' } } });
    renderAt('/account');
    expect(await screen.findByText(/a batch is deleted 1 day after you create it. You can/)).toBeTruthy();
    type('New password', 'a better password');
    click('Save password');
    await screen.findByText('Your password was changed.');
    expect(calls.at(-1)).toEqual({ route: 'POST /api/auth/password', body: { password: 'a better password' } });
  });
});

describe('installing', () => {
  it('offers the application once, when the browser allows it', async () => {
    watchForInstallOffer();
    stubApi({ 'GET /api/account': { data: account } });
    renderAt('/account');
    await screen.findByRole('heading', { name: 'Account' });
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
    const prompt = vi.fn(async () => undefined);
    act(() => void window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt })));
    click('Install app');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Install app' })).toBeNull();
  });
});
