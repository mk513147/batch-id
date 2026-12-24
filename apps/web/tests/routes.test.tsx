import type { Account, Plan } from '@batch-id/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../src/app/query-client.ts';
import { routes } from '../src/app/routes.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const plan = (id: string, overrides: Partial<Plan> = {}): Plan => ({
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
const account: Account = {
  email: 'user@example.com',
  plan: plan('free'),
  usage: { periodStart: '2026-12-01', periodEnd: '2027-01-01', used: 12, reserved: 3 },
};

type Reply = { data: unknown } | { status: number; code: string; message: string };
const signedOut: Reply = { status: 401, code: 'UNAUTHENTICATED', message: 'Sign in to continue.' };
const ok = (status: string): Reply => ({ data: { status } });

/** Answers API calls from a table and records them. Unlisted calls fail the test. */
function stubApi(replies: Record<string, Reply | (() => Reply)>) {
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

function renderAt(path: string) {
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

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('dashboard', () => {
  it('shows the plan and quota, counting uploads in progress as unavailable', async () => {
    stubApi({ 'GET /api/account': { data: account } });
    renderAt('/dashboard');
    expect(await screen.findByText('35 left')).toBeTruthy();
    expect(screen.getByText('12 of 50 used, 3 uploading')).toBeTruthy();
    expect(screen.getByText(/Resets on .*2027/)).toBeTruthy();
    expect(screen.getByText('user@example.com')).toBeTruthy();
  });

  it('never shows negative quota after a downgrade', async () => {
    const usage = { ...account.usage, used: 400 };
    stubApi({ 'GET /api/account': { data: { ...account, usage } } });
    renderAt('/dashboard');
    expect(await screen.findByText('0 left')).toBeTruthy();
  });

  it('sends signed-out users to sign in, then back to the page they wanted', async () => {
    let signedIn = false;
    stubApi({
      'GET /api/account': () => (signedIn ? { data: account } : signedOut),
      'GET /api/plans': { data: [plan('free')] },
      'POST /api/auth/sign-in': () => {
        signedIn = true;
        return ok('signed_in');
      },
    });
    const router = renderAt('/plans');
    await screen.findByRole('heading', { name: 'Sign in' });
    type('Email', 'user@example.com');
    type('Password', 'secret password');
    click('Sign in');
    expect(await screen.findByRole('heading', { name: 'Plans' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/plans');
  });

  it('signs out', async () => {
    stubApi({ 'GET /api/account': { data: account }, 'POST /api/auth/sign-out': ok('signed_out') });
    const router = renderAt('/dashboard');
    await screen.findByText('35 left');
    click('Sign out');
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});

describe('plans', () => {
  it('offers only self-service plans', async () => {
    const calls = stubApi({
      'GET /api/account': { data: { ...account, plan: plan('pro') } },
      'GET /api/plans': { data: [plan('free', { selfService: true }), plan('basic'), plan('pro')] },
      'PUT /api/account/plan': { data: account },
    });
    renderAt('/plans');
    await screen.findByText('Your current plan');
    expect(screen.getAllByText('Assigned by an administrator')).toHaveLength(1);
    click('Switch to Free');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Switch to Free' })).toBeNull());
    expect(calls.at(-1)).toEqual({ route: 'PUT /api/account/plan', body: { planId: 'free' } });
  });
});

describe('authentication pages', () => {
  it('shows why sign-in failed', async () => {
    const message = 'The email or password is incorrect.';
    stubApi({ 'POST /api/auth/sign-in': { status: 401, code: 'INVALID_CREDENTIALS', message } });
    renderAt('/sign-in');
    type('Email', 'user@example.com');
    type('Password', 'wrong');
    click('Sign in');
    expect((await screen.findByRole('alert')).textContent).toBe(message);
  });

  it('asks new users to check their email', async () => {
    stubApi({ 'POST /api/auth/sign-up': ok('email_sent') });
    renderAt('/sign-up');
    type('Email', 'user@example.com');
    type('Password', 'long enough');
    click('Create account');
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeTruthy();
  });

  it('uses a confirmation code exactly once, even in StrictMode', async () => {
    const calls = stubApi({ 'POST /api/auth/link': ok('signed_in'), 'GET /api/account': { data: account } });
    renderAt('/auth/confirm?code=abc');
    await screen.findByText('35 left');
    expect(calls.filter((call) => call.route === 'POST /api/auth/link')).toEqual([
      { route: 'POST /api/auth/link', body: { flow: 'signup', code: 'abc' } },
    ]);
  });

  it('sets a new password after recovery, keeping the session if the first try is rejected', async () => {
    let attempts = 0;
    const calls = stubApi({
      'POST /api/auth/link': ok('signed_in'),
      'POST /api/auth/password': () =>
        attempts++ === 0 ? { status: 400, code: 'WEAK_PASSWORD', message: 'Choose a stronger password.' } : ok('password_set'),
      'GET /api/account': { data: account },
    });
    renderAt('/auth/reset?code=abc');
    await screen.findByRole('heading', { name: 'Set a new password' });
    type('New password', 'password');
    click('Save password');
    await screen.findByText('Choose a stronger password.');
    type('New password', 'much better password');
    click('Save password');
    await screen.findByText('35 left');
    expect(calls.filter((call) => call.route === 'POST /api/auth/link')).toHaveLength(1);
  });

  it('explains links that expired before reaching us', async () => {
    stubApi({});
    renderAt('/auth/reset?error=access_denied&error_code=otp_expired');
    expect(await screen.findByText('This link has expired or was already used.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Request a new link' })).toBeTruthy();
  });
});

it('shows a not-found page', async () => {
  renderAt('/missing');
  expect(await screen.findByText('Page not found')).toBeTruthy();
});
