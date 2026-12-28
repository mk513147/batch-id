import { createHash } from 'node:crypto';
import { finishedPhotoSchema, type Account, type Batch, type Photo, type Plan, type Preset } from '@batch-id/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, vi } from 'vitest';
import { createQueryClient } from '../src/app/query-client.ts';
import { routes } from '../src/app/routes.tsx';

// jsdom has no modal dialogs and cannot scroll.
HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close = function () {
  this.removeAttribute('open');
};

window.scrollTo = () => undefined;

export const plan = (id: string, overrides: Partial<Plan> = {}): Plan => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  maxImagesPerBatch: 5,
  maxImagesPerPeriod: 50,
  maxFileBytes: 10_000_000,
  maxUploadBytes: 50_000_000,
  maxUnzippedBytes: 100_000_000,
  retentionDays: 1,
  outputFormats: ['jpeg'],
  maxBackgroundsPerPeriod: 10,
  fullBackgrounds: false,
  singleBackgrounds: false,
  selfService: false,
  prices: { inr: { month: 0, year: 0 }, usd: { month: 0, year: 0 } },
  ...overrides,
});
export const account: Account = {
  email: 'user@example.com',
  isAdmin: false,
  hasPassword: true,
  plan: plan('free'),
  paidUntil: null,
  usage: { periodStart: '2026-12-01', periodEnd: '2027-01-01', used: 12, reserved: 3, usedByOthers: 0, backgrounds: 0 },
};

export const PRESETS: Preset[] = [
  { id: '00000000-0000-4000-8000-000000000001', name: '35 × 45 mm', width: 413, height: 531, dpi: 300, eyeLine: 0.42, headHeight: 0.7, own: false },
  { id: '00000000-0000-4000-8000-000000000002', name: '2 × 2 in', width: 600, height: 600, dpi: 300, eyeLine: 0.4, headHeight: 0.6, own: false },
];
/** The start and end of a PNG file, without the picture. Different seeds make different files. */
export function png(seed = 0, width = 2000, height = 3000): Uint8Array<ArrayBuffer> {
  const file = new Uint8Array(57);
  const view = new DataView(file.buffer);
  file.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  view.setUint32(8, 13);
  view.setUint32(12, 0x49484452);
  view.setUint32(16, width);
  view.setUint32(20, height);
  view.setUint32(29, seed);
  view.setUint32(37, 0x49454e44);
  return file;
}
export const fingerprintOf = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');

/** A photo the server knows, with a crop in the middle that has the shape of the first preset. */
export const photoOf = (overrides: Partial<Photo> = {}): Photo => ({
  id: crypto.randomUUID(),
  fingerprint: crypto.randomUUID().replaceAll('-', '').repeat(2),
  name: 'me.jpg',
  status: 'ready',
  flags: [],
  size: { width: 2000, height: 3000 },
  crop: { centreX: 1000, centreY: 1500, width: (1000 * 413) / 531, height: 1000, angle: 0 },
  background: null,
  output: { format: 'jpeg', bytes: 81_200 },
  ...overrides,
});
export const batchOf = (photos: Photo[], overrides: Partial<Batch> = {}): Batch => ({
  id: '6f1f7f0e-3c1c-4a55-9a53-111111111111',
  status: 'open',
  createdAt: '2026-12-24T10:00:00Z',
  expiresAt: '2099-01-01T10:00:00Z',
  deletedAt: null,
  photos,
  preset: PRESETS[0]!,
  ...overrides,
});

export type Reply = { data: unknown } | { status: number; code: string; message: string };
export const signedOut: Reply = { status: 401, code: 'UNAUTHENTICATED', message: 'Sign in to continue.' };
export const ok = (status: string): Reply => ({ data: { status } });

/** The sign-in pages with an email provider, and without one. */
const emailOn: Reply = { data: { emailEnabled: true, contactUrl: null, operatorName: null } };
export const emailOff: Reply = { data: { emailEnabled: false, contactUrl: 'https://wa.me/123', operatorName: null } };

export interface ApiCall {
  route: string;
  body: unknown;
}
/** Answers API calls from a table and records them. Unlisted calls fail the test. */
export function stubApi(given: Record<string, Reply | ((init: RequestInit) => Reply)>) {
  const replies: typeof given = { 'GET /api/auth/options': emailOn, ...given };
  const calls: ApiCall[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const route = `${init.method} ${path}`;
    calls.push({ route, body: init.body instanceof Blob ? init.body : init.body ? JSON.parse(String(init.body)) : undefined });
    const entry = replies[route];
    if (!entry) throw new Error(`Unexpected call: ${route}`);
    const reply = typeof entry === 'function' ? entry(init) : entry;
    if ('data' in reply) return new Response(JSON.stringify(reply));
    const { status, ...error } = reply;
    return new Response(JSON.stringify({ error: { ...error, requestId: 'r1' } }), { status });
  });
  return calls;
}

export function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <StrictMode>
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
  return router;
}

export const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
export const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
/** Answers the question in the open dialog with the button of this name. */
export const answer = async (name: string) => {
  fireEvent.click(within(await screen.findByRole('dialog', { name: /\?$/ })).getByRole('button', { name }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: /\?$/ })).toBeNull());
};

export const fileOf = (seed: number, name = `${seed}.png`) => new File([png(seed)], name);
export const printOf = (seed: number) => fingerprintOf(png(seed));
export const choose = (...files: File[]) => fireEvent.change(screen.getByLabelText('Photos or ZIP files'), { target: { files } });

/** jsdom cannot make addresses for files. */
export function stubPreviews() {
  URL.createObjectURL = () => `blob:${crypto.randomUUID()}`;
  URL.revokeObjectURL = () => undefined;
}

/** Accepts these photos in a batch, as the API does. */
export function saveReplies(batch: Batch, seeds: number[]): Parameters<typeof stubApi>[0] {
  const path = `/api/batches/${batch.id}`;
  const saved = new Map<string, Photo>();
  let preset = batch.preset;
  const save = (fingerprint: string) => (init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const { crop, name, format } = finishedPhotoSchema.parse(JSON.parse(decodeURIComponent(headers['X-Photo-Details']!)));
    const output = { format, bytes: (init.body as Blob).size } as const;
    const photo = photoOf({ ...saved.get(fingerprint), fingerprint, name, crop: { ...crop, width: 1 }, output });
    saved.set(fingerprint, photo);
    return { data: photo };
  };
  return {
    [`GET ${path}`]: () => ({ data: { ...batch, preset, photos: [...saved.values()] } }),
    [`PUT ${path}/size`]: (init) => {
      preset = PRESETS.find(({ id }) => id === (JSON.parse(String(init.body)) as { presetId: string }).presetId)!;
      return { data: { ...batch, preset, photos: [...saved.values()] } };
    },
    ...Object.fromEntries(seeds.map((seed) => [`PUT ${path}/photos/${printOf(seed)}`, save(printOf(seed))])),
  };
}
