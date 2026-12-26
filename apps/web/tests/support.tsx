import type { Account, Batch, Photo, Plan, Preset } from '@batch-id/contracts';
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
  selfService: false,
  ...overrides,
});
export const account: Account = {
  email: 'user@example.com',
  plan: plan('free'),
  usage: { periodStart: '2026-12-01', periodEnd: '2027-01-01', used: 12, reserved: 3 },
};

export const PRESETS: Preset[] = [
  { id: '00000000-0000-4000-8000-000000000001', name: '35 × 45 mm', width: 413, height: 531, dpi: 300, eyeLine: 0.42, headHeight: 0.7, own: false },
  { id: '00000000-0000-4000-8000-000000000002', name: '2 × 2 in', width: 600, height: 600, dpi: 300, eyeLine: 0.4, headHeight: 0.6, own: false },
];
/** A photo of 2000 × 3000 pixels with a crop in the middle that has the shape of the first preset. */
export const photoOf = (overrides: Partial<Photo> = {}): Photo => ({
  id: crypto.randomUUID(),
  fingerprint: '0'.repeat(64),
  name: 'me.jpg',
  status: 'ready',
  flags: [],
  size: { width: 2000, height: 3000 },
  crop: { centreX: 1000, centreY: 1500, width: (1000 * 413) / 531, height: 1000, angle: 0 },
  edited: false,
  hasFace: true,
  hasPreview: true,
  output: null,
  ...overrides,
});
export const batchOf = (photos: Photo[], overrides: Partial<Batch> = {}): Batch => ({
  id: '6f1f7f0e-3c1c-4a55-9a53-111111111111',
  status: 'submitted',
  createdAt: '2026-12-24T10:00:00Z',
  expiresAt: '2099-01-01T10:00:00Z',
  deletedAt: null,
  uploads: [],
  photos,
  preset: PRESETS[0]!,
  ...overrides,
});

export type Reply = { data: unknown } | { status: number; code: string; message: string };
export const signedOut: Reply = { status: 401, code: 'UNAUTHENTICATED', message: 'Sign in to continue.' };
export const ok = (status: string): Reply => ({ data: { status } });

/** Answers API calls from a table and records them. Unlisted calls fail the test. */
export function stubApi(replies: Record<string, Reply | (() => Reply)>) {
  const calls: { route: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const route = `${init.method} ${path}`;
    calls.push({ route, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const entry = replies[route];
    if (!entry) throw new Error(`Unexpected call: ${route}`);
    const reply = typeof entry === 'function' ? entry() : entry;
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
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
};
