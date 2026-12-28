import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openPage } from '../src/lib/open-page.ts';
import { account, click, emailOff, ok, plan, renderAt, signedOut, stubApi, type } from './support.tsx';

vi.mock('../src/lib/open-page.ts', () => ({ openPage: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(openPage).mockReset();
  sessionStorage.clear();
});

describe('dashboard', () => {
  it('shows the plan and quota, counting photos being saved as unavailable', async () => {
    stubApi({ 'GET /api/account': { data: account } });
    renderAt('/dashboard');
    expect(await screen.findByText('35 left')).toBeTruthy();
    expect(screen.getByText('12 of 50 used, 3 being saved')).toBeTruthy();
    expect(screen.getByText(/Resets on .*2027/)).toBeTruthy();
    expect(screen.getByText('user@example.com')).toBeTruthy();
  });

  it('says until when a plan is paid, and when it has ended', async () => {
    stubApi({ 'GET /api/account': { data: { ...account, plan: plan('pro'), paidUntil: '2099-03-05' } } });
    renderAt('/dashboard');
    expect(await screen.findByText(/Paid until .*2099/)).toBeTruthy();
    cleanup();
    stubApi({ 'GET /api/account': { data: { ...account, plan: plan('free', { selfService: true }), paidUntil: '2026-01-05' } } });
    renderAt('/dashboard');
    expect(await screen.findByText(/Your paid plan ended after .*2026/)).toBeTruthy();
  });

  it('never shows negative quota after a downgrade', async () => {
    const usage = { ...account.usage, used: 400 };
    stubApi({ 'GET /api/account': { data: { ...account, usage } } });
    renderAt('/dashboard');
    expect(await screen.findByText('0 left')).toBeTruthy();
  });

  it('explains photos used by other accounts in this browser', async () => {
    stubApi({ 'GET /api/account': { data: { ...account, usage: { ...account.usage, usedByOthers: 30 } } } });
    renderAt('/dashboard');
    expect(await screen.findByText('5 left')).toBeTruthy();
    expect(screen.getByText(/^30 more used by other Free accounts in this browser/)).toBeTruthy();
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

  it('tells suspended users whom to ask', async () => {
    stubApi({
      'GET /api/auth/options': { data: { emailEnabled: false, contactUrl: 'mailto:help@example.com', operatorName: null } },
      'GET /api/account': { status: 403, code: 'ACCOUNT_SUSPENDED', message: 'Your account is suspended.' },
    });
    renderAt('/dashboard');
    expect(await screen.findByRole('heading', { name: 'Your account is suspended' })).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'help@example.com' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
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
    // It cannot be undone, so it asks first.
    click('Switch to Free');
    expect(screen.getByRole('dialog', { name: 'Switch to the Free plan?' })).toBeTruthy();
    expect(calls.some((call) => call.route.startsWith('PUT'))).toBe(false);
    click('Switch plan');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Switch to Free' })).toBeNull());
    expect(calls.at(-1)).toEqual({ route: 'PUT /api/account/plan', body: { planId: 'free' } });
  });

  it('shows prices in both currencies, and how to ask for a plan', async () => {
    const prices = { inr: { month: 149, year: 999 }, usd: { month: 5, year: 39 } };
    const contact = (contactUrl: string) => ({ data: { emailEnabled: false, contactUrl, operatorName: null } });
    const replies = { 'GET /api/account': { data: account }, 'GET /api/plans': { data: [plan('free', { selfService: true }), plan('basic', { prices })] } };
    stubApi({ ...replies, 'GET /api/auth/options': contact('mailto:help@example.com') });
    renderAt('/plans');
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    await screen.findByRole('button', { name: 'Contact us to get Basic' });
    // The address is nowhere on the page.
    expect(document.body.innerHTML).not.toContain('help@example.com');
    fireEvent.click(screen.getByRole('radio', { name: '₹ INR' }));
    expect(screen.getByText('₹999')).toBeTruthy();
    expect(screen.getByText('per year, 44% less than monthly')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '$ USD' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Monthly' }));
    expect(screen.getByText('$5')).toBeTruthy();
    expect(screen.getByText('per month')).toBeTruthy();
    click('Contact us to get Basic');
    const mail = new URL(vi.mocked(openPage).mock.lastCall![0]);
    expect(mail.pathname).toBe('help@example.com');
    expect(mail.searchParams.get('body')).toBe('Hello, I would like the Basic plan of Batch ID, paid monthly ($5).\nMy account: user@example.com');

    cleanup();
    stubApi({ ...replies, 'GET /api/auth/options': contact('https://wa.me/123') });
    renderAt('/plans');
    fireEvent.click(await screen.findByRole('button', { name: 'Contact us to get Basic' }));
    expect(opened.mock.lastCall).toEqual([expect.stringMatching(/^https:\/\/wa\.me\/123\?text=Hello/), '_blank', 'noopener']);
    opened.mockRestore();
  });
});

describe('account', () => {
  it('offers to change the password only if there is one', async () => {
    stubApi({ 'GET /api/account': { data: account } });
    renderAt('/account');
    expect(await screen.findByRole('heading', { name: 'Change password' })).toBeTruthy();
    cleanup();
    stubApi({ 'GET /api/account': { data: { ...account, hasPassword: false } } });
    renderAt('/account');
    expect(await screen.findByRole('heading', { name: 'Cookies' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Change password' })).toBeNull();
  });
});

describe('signing in with Google', () => {
  const url = 'https://project.supabase.co/auth/v1/authorize?provider=google';

  it('opens Google and then the page the user wanted', async () => {
    let signedIn = false;
    const calls = stubApi({
      'GET /api/account': () => (signedIn ? { data: account } : signedOut),
      'GET /api/plans': { data: [plan('free')] },
      'POST /api/auth/google': { data: { url } },
      'POST /api/auth/link': () => {
        signedIn = true;
        return ok('signed_in');
      },
    });
    renderAt('/plans');
    await screen.findByRole('heading', { name: 'Sign in' });
    click('Continue with Google');
    await waitFor(() => expect(openPage).toHaveBeenCalledExactlyOnceWith(url));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Opening Google…' }).disabled).toBe(true);
    // The browser shows the same page again when the user goes back.
    fireEvent(window, Object.assign(new Event('pageshow'), { persisted: true }));
    expect(await screen.findByRole('button', { name: 'Continue with Google' })).toBeTruthy();

    cleanup();
    const router = renderAt('/auth/google?code=abc');
    expect(await screen.findByRole('heading', { name: 'Plans' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/plans');
    expect(calls.filter((call) => call.route === 'POST /api/auth/link')).toEqual([
      { route: 'POST /api/auth/link', body: { flow: 'google', code: 'abc' } },
    ]);
  });

  it('explains when it was cancelled or the page is opened again', async () => {
    const message = 'Open this link in the browser where you requested it.';
    stubApi({ 'POST /api/auth/link': { status: 400, code: 'LINK_OTHER_BROWSER', message } });
    for (const query of ['error=access_denied', 'code=used']) {
      renderAt(`/auth/google?${query}`);
      expect((await screen.findByRole('alert')).textContent).toMatch(/^Signing in with Google was cancelled/);
      expect(screen.getByRole('link', { name: 'Back to sign in' })).toBeTruthy();
      cleanup();
    }
  });
});

describe('privacy policy', () => {
  it('can be read without an account, and names who is responsible', async () => {
    const options = { emailEnabled: false, contactUrl: 'mailto:help@example.com', operatorName: 'Studio Example' };
    stubApi({ 'GET /api/auth/options': { data: options }, 'GET /api/plans': { data: [plan('free'), plan('pro', { retentionDays: 30 })] } });
    renderAt('/privacy');
    expect(await screen.findByText(/It is run by Studio Example/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'help@example.com' }).getAttribute('href')).toBe('mailto:help@example.com');
    expect(await screen.findByText('Pro: 30 days')).toBeTruthy();
  });

  it('is linked from the home and sign-in pages', async () => {
    stubApi({});
    for (const path of ['/', '/sign-in']) {
      renderAt(path);
      expect((await screen.findByRole('link', { name: 'Privacy policy' })).getAttribute('href')).toBe('/privacy');
      cleanup();
    }
  });
});

describe('without an email provider', () => {
  it('offers Google, a password and a way to contact us', async () => {
    stubApi({ 'GET /api/auth/options': emailOff });
    renderAt('/sign-in');
    const contact = await screen.findByRole('link', { name: 'Contact us' });
    expect([contact.getAttribute('href'), contact.getAttribute('rel')]).toEqual(['https://wa.me/123', 'noopener noreferrer']);
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Create an account' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Forgot password?' })).toBeNull();
  });

  it('does not ask for an email address in vain', async () => {
    stubApi({ 'GET /api/auth/options': emailOff });
    for (const path of ['/sign-up', '/forgot-password']) {
      renderAt(path);
      expect(await screen.findByRole('link', { name: 'Contact us' })).toBeTruthy();
      expect(screen.queryByLabelText('Email')).toBeNull();
      cleanup();
    }
  });

  it('still lets people sign in if it cannot find out what is offered', async () => {
    stubApi({ 'GET /api/auth/options': { status: 500, code: 'INTERNAL_ERROR', message: 'Broken' } });
    renderAt('/sign-in');
    expect(await screen.findByLabelText('Password')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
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

  it('says that it is working until the answer is here', async () => {
    let answer: (response: Response) => void = () => undefined;
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (answer = resolve)));
    renderAt('/sign-in');
    type('Email', 'user@example.com');
    type('Password', 'secret password');
    click('Sign in');
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Signing in…' });
    expect([button.disabled, button.getAttribute('aria-busy')]).toEqual([true, 'true']);
    answer(new Response('{}', { status: 502 }));
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Sign in' })).disabled).toBe(false);
  });

  it('asks new users to check their email', async () => {
    stubApi({ 'POST /api/auth/sign-up': ok('email_sent') });
    renderAt('/sign-up');
    await screen.findByLabelText('Email');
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
