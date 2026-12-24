import type { Batch, Photo, Upload } from '@batch-id/contracts';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { account, click, renderAt, stubApi } from './support.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const BATCH = '6f1f7f0e-3c1c-4a55-9a53-111111111111';
const KEY = '6f1f7f0e-3c1c-4a55-9a53-222222222222';
const batch = (uploads: Upload[] = []): Batch => ({
  id: BATCH, status: 'open', createdAt: '2026-12-24T10:00:00Z', expiresAt: '2026-12-25T10:00:00Z', uploads, photos: [],
});
const photoResult = (name: string, status: Photo['status'], flags: Photo['flags'] = []): Photo => ({ id: crypto.randomUUID(), name, status, flags });
const PRESETS = [
  { id: '00000000-0000-4000-8000-000000000001', name: '35 × 45 mm', width: 413, height: 531, dpi: 300 },
  { id: '00000000-0000-4000-8000-000000000002', name: '2 × 2 in', width: 600, height: 600, dpi: 300 },
];
const upload = (overrides: Partial<Upload>): Upload => ({
  key: KEY, kind: 'photo', name: 'me.jpg', status: 'accepted', rejection: null, acceptedCount: 0, rejectedFiles: [], ...overrides,
});

/** Stands in for XMLHttpRequest. Tests decide when and how each upload ends. */
function stubUploads() {
  const sent: FakeXhr[] = [];
  class FakeXhr {
    upload: { onprogress?: (event: object) => void; onload?: () => void } = {};
    headers: Record<string, string> = {};
    path = '';
    status = 0;
    responseText = '';
    onload?: () => void;
    onerror?: () => void;
    onabort?: () => void;
    onloadend?: () => void;
    open(_method: string, path: string) {
      this.path = path;
    }
    setRequestHeader(name: string, value: string) {
      this.headers[name] = value;
    }
    send() {
      sent.push(this);
    }
    abort() {
      this.onabort?.();
      this.onloadend?.();
    }
    get key() {
      return this.path.split('/').at(-1)!;
    }
    reply(result: Partial<Upload>) {
      this.status = 200;
      this.responseText = JSON.stringify({ data: upload({ key: this.key, name: decodeURIComponent(this.headers['X-File-Name']!), ...result }) });
      this.onload?.();
      this.onloadend?.();
    }
  }
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  return sent;
}

async function openBatch(uploads?: Upload[], extra: Parameters<typeof stubApi>[0] = {}) {
  const sent = stubUploads();
  const calls = stubApi({ 'GET /api/account': { data: account }, [`GET /api/batches/${BATCH}`]: { data: batch(uploads) }, 'GET /api/presets': { data: PRESETS }, ...extra });
  const router = renderAt(`/batches/${BATCH}`);
  await screen.findByRole('heading', { name: 'Upload photos' });
  return { sent, calls, router };
}

const choose = (...files: File[]) => fireEvent.change(screen.getByLabelText('Photos or ZIP files'), { target: { files } });
const photo = (name: string) => new File([name], name);
const counts = () => screen.getByText(/rejected$/, { selector: 'p' }).textContent;

describe('batch page', () => {
  it('starts a batch from the dashboard', async () => {
    stubApi({ 'GET /api/account': { data: account }, 'POST /api/batches': { data: batch() } });
    const router = renderAt('/dashboard');
    await screen.findByText('35 left');
    click('Upload photos');
    await waitFor(() => expect(router.state.location.pathname).toBe(`/batches/${BATCH}`));
  });

  it('shows progress, then the accepted and rejected counts', async () => {
    const { sent } = await openBatch();
    choose(photo('Zoë.jpg'), photo('fake.png'));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]!.headers).toMatchObject({ 'X-Upload-Kind': 'photo', 'X-File-Name': 'Zo%C3%AB.jpg' });
    expect(sent[0]!.headers['X-Content-SHA256']).toMatch(/^[0-9a-f]{64}$/);
    sent[0]!.upload.onprogress!({ loaded: 42, total: 100 });
    expect(await screen.findByText('42%')).toBeTruthy();
    sent[0]!.reply({ acceptedCount: 1 });
    sent[1]!.reply({ status: 'rejected', rejection: 'unsupported_type' });
    await waitFor(() => expect(counts()).toBe('1 accepted, 1 rejected'));
    expect(screen.getByText('Uploaded')).toBeTruthy();
    expect(screen.getByText('Not a JPEG, PNG or WebP photo')).toBeTruthy();
  });

  it('refuses unsuitable and surplus files without sending them', async () => {
    const { sent } = await openBatch([upload({ acceptedCount: 4 })]);
    choose(photo('notes.txt'), photo('1.jpg'), photo('2.jpg'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(counts()).toBe('4 accepted, 2 rejected');
    expect(screen.getByText('More photos than your plan allows in one batch')).toBeTruthy();
  });

  it('sends a ZIP and lists what was left out of it', async () => {
    const { sent } = await openBatch([
      upload({ kind: 'archive', name: 'old.zip', acceptedCount: 2, rejectedFiles: [{ name: 'notes.txt', reason: 'unsupported_type' }] }),
    ]);
    expect(counts()).toBe('2 accepted, 1 rejected');
    expect(screen.getByText('2 photos added')).toBeTruthy();
    expect(screen.getByText('notes.txt: Not a JPEG, PNG or WebP photo')).toBeTruthy();
    choose(photo('new.zip'));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.headers['X-Upload-Kind']).toBe('archive');
    sent[0]!.reply({ kind: 'archive', status: 'extracting' });
    expect(await screen.findByText('Opening ZIP file…')).toBeTruthy();
  });

  it('cancels an upload', async () => {
    const { sent, calls } = await openBatch();
    // The key is chosen by the page, so the reply is added once it is known.
    const fetchStub = globalThis.fetch;
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
      if (init.method !== 'DELETE') return fetchStub(path, init);
      calls.push({ route: `DELETE ${path}`, body: undefined });
      return new Response(JSON.stringify({ data: upload({ key: path.split('/').at(-1)!, status: 'rejected', rejection: 'cancelled' }) }));
    });
    choose(photo('me.jpg'));
    await waitFor(() => expect(sent).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel me.jpg' }));
    await waitFor(() => expect(calls.at(-1)!.route).toBe(`DELETE ${sent[0]!.path}`));
    expect(screen.queryByText('me.jpg')).toBeNull();
    expect(counts()).toBe('0 accepted, 0 rejected');
  });

  it('lets the user remove an upload interrupted by a reload', async () => {
    const path = `/api/batches/${BATCH}/uploads/${KEY}`;
    const { calls } = await openBatch([upload({ status: 'uploading' })], {
      [`DELETE ${path}`]: { data: upload({ status: 'rejected', rejection: 'cancelled' }) },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove me.jpg' }));
    await waitFor(() => expect(calls.some((call) => call.route === `DELETE ${path}`)).toBe(true));
  });

  it('asks before leaving while files are uploading', async () => {
    const { sent, router } = await openBatch();
    choose(photo('me.jpg'));
    await waitFor(() => expect(sent).toHaveLength(1));
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    window.confirm = confirm;
    fireEvent.click(screen.getByRole('link', { name: 'Plans' }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(router.state.location.pathname).toBe(`/batches/${BATCH}`);
    expect(screen.getByText('me.jpg')).toBeTruthy();
  });

  it('explains a batch that does not exist', async () => {
    stubApi({
      'GET /api/account': { data: account },
      [`GET /api/batches/${BATCH}`]: { status: 404, code: 'NOT_FOUND', message: 'This batch does not exist.' },
    });
    renderAt(`/batches/${BATCH}`);
    expect((await screen.findByRole('alert')).textContent).toBe('This batch does not exist.');
  });
});

describe('processing', () => {
  const process = `/api/batches/${BATCH}/process`;
  const submitted = (photos: Photo[]): Batch => ({ ...batch([upload({ acceptedCount: photos.length })]), status: 'submitted', photos });

  it('processes the photos in the chosen size and shows progress', async () => {
    const { calls } = await openBatch([upload({ acceptedCount: 2 })], {
      [`POST ${process}`]: { data: submitted([photoResult('a.jpg', 'processing'), photoResult('b.jpg', 'ready')]) },
    });
    fireEvent.change(await screen.findByLabelText('Photo size'), { target: { value: PRESETS[1]!.id } });
    click('Process photos');
    expect(await screen.findByText('1 of 2 processed')).toBeTruthy();
    expect(calls.find((call) => call.route === `POST ${process}`)!.body).toEqual({ presetId: PRESETS[1]!.id });
    expect(screen.queryByLabelText('Photos or ZIP files')).toBeNull();
  });

  it('waits for uploads and ZIP files to finish', async () => {
    await openBatch([upload({ acceptedCount: 1 }), upload({ key: BATCH, kind: 'archive', status: 'extracting' })]);
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Process photos' })).disabled).toBe(true);
  });

  it('explains what to check in each photo', async () => {
    stubApi({
      'GET /api/account': { data: account },
      [`GET /api/batches/${BATCH}`]: {
        data: submitted([
          photoResult('good.jpg', 'ready'),
          photoResult('odd.jpg', 'needs_review', ['multiple_faces', 'blurry']),
          photoResult('broken.jpg', 'failed'),
        ]),
      },
    });
    renderAt(`/batches/${BATCH}`);
    expect(await screen.findByText('1 ready, 1 to check, 1 failed')).toBeTruthy();
    expect(screen.getByText('Check: More than one face. The largest was used. Blurry')).toBeTruthy();
    expect(screen.getByText('This file could not be processed')).toBeTruthy();
  });

  it('shows why processing could not start', async () => {
    await openBatch([upload({ acceptedCount: 1 })], {
      [`POST ${process}`]: { status: 409, code: 'BATCH_NOT_READY', message: 'A ZIP file is still being opened.' },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Process photos' }));
    expect(await screen.findByText(/A ZIP file is still being opened/)).toBeTruthy();
  });
});
