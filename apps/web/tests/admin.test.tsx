import type { AdminOverview, AdminUser } from '@batch-id/contracts';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addMonths, daysUntil, today } from '../src/lib/paid-days.ts';
import { account, answer, click, plan, renderAt, stubApi, type } from './support.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const overview: AdminOverview = { users: 1234, newUsers: 5, photosThisMonth: 678, openBatches: 9, storedFiles: 40, storedBytes: 3_200_000 };
const userOf = (email: string, overrides: Partial<AdminUser> = {}): AdminUser => ({
  id: crypto.randomUUID(),
  email,
  joinedAt: '2026-12-24T10:00:00Z',
  isAdmin: false,
  isManaged: false,
  isSuspended: false,
  planId: 'free',
  paidUntil: null,
  used: 12,
  maxImagesPerPeriod: 50,
  openBatches: 1,
  ...overrides,
});
const common = {
  'GET /api/account': { data: { ...account, isAdmin: true } },
  'GET /api/plans': { data: [plan('free'), plan('pro', { maxImagesPerPeriod: 5000 })] },
  'GET /api/admin/overview': { data: overview },
};

describe('admin page', () => {
  it('is not offered to others, and asks for nothing', async () => {
    const calls = stubApi({ 'GET /api/account': { data: account } });
    renderAt('/admin');
    expect(await screen.findByText('This page is only for administrators.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull();
    expect(calls.some((call) => call.route.includes('admin'))).toBe(false);
  });

  it('shows figures and users, a page at a time', async () => {
    const [first, second] = [userOf('ann@example.com', { isAdmin: true }), userOf('ben@example.com')];
    stubApi({
      ...common,
      'GET /api/admin/users': { data: { users: [first], next: first.id } },
      [`GET /api/admin/users?before=${first.id}`]: { data: { users: [second], next: null } },
    });
    renderAt('/admin');
    expect(await screen.findByText((1234).toLocaleString())).toBeTruthy();
    expect(screen.getByText('40 files stored, 3.2 MB')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Admin' })).toBeTruthy();
    expect(await screen.findByText('ann@example.com')).toBeTruthy();
    click('Show more users');
    expect(await screen.findByText('ben@example.com')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show more users' })).toBeNull();
  });

  it('searches by email', async () => {
    stubApi({
      ...common,
      'GET /api/admin/users': { data: { users: [userOf('ann@example.com')], next: null } },
      'GET /api/admin/users?search=a%2Bb': { data: { users: [], next: null } },
    });
    renderAt('/admin');
    await screen.findByText('ann@example.com');
    type('Search by email', ' a+b ');
    expect(await screen.findByText('No email address contains this.')).toBeTruthy();
  });

  it('changes a plan after asking', async () => {
    const user = userOf('ann@example.com');
    const changed = { ...user, planId: 'pro', maxImagesPerPeriod: 5000 };
    let current = user;
    const route = `PUT /api/admin/users/${user.id}/plan`;
    const calls = stubApi({
      ...common,
      'GET /api/admin/users': () => ({ data: { users: [current], next: null } }),
      [route]: () => ({ data: (current = changed) }),
    });
    renderAt('/admin');
    const select = await screen.findByLabelText<HTMLSelectElement>('Plan of ann@example.com');
    fireEvent.change(select, { target: { value: 'pro' } });
    await answer('Cancel');
    expect(select.value).toBe('free');
    expect(calls.some((call) => call.route === route)).toBe(false);
    fireEvent.change(select, { target: { value: 'pro' } });
    await answer('Change plan');
    await waitFor(() => expect(screen.getByText(/^12 of 5.?000 photos this month$/)).toBeTruthy());
    expect(select.value).toBe('pro');
    expect(calls.find((call) => call.route === route)!.body).toEqual({ planId: 'pro' });
  });

  it('shows who has paid and for how long, and records payments', async () => {
    const prices = { inr: { month: 399, year: 2999 }, usd: { month: 15, year: 119 } };
    const day = (days: number) => new Date(Date.parse(today()) + days * 86_400_000).toISOString().slice(0, 10);
    const ann = userOf('ann@example.com', { planId: 'pro' });
    const others = [
      userOf('ben@example.com', { planId: 'pro', paidUntil: day(12) }),
      userOf('cid@example.com', { planId: 'pro', paidUntil: day(-3) }),
      userOf('dan@example.com'),
      userOf('eve@example.com', { paidUntil: day(-1) }),
    ];
    let users = [ann, ...others];
    const route = `PUT /api/admin/users/${ann.id}/payment`;
    const calls = stubApi({
      ...common,
      'GET /api/plans': { data: [plan('free'), plan('pro', { prices })] },
      'GET /api/admin/users': () => ({ data: { users, next: null } }),
      [route]: (init) => {
        const paid = { ...ann, ...(JSON.parse(String(init.body)) as { paidUntil: string | null }) };
        users = [paid, ...others];
        return { data: paid };
      },
    });
    renderAt('/admin');
    expect(await screen.findByText('Not paid')).toBeTruthy();
    expect(screen.getByText('Paid, 12 days left')).toBeTruthy();
    expect(screen.getByText('Paid time ended 3 days ago')).toBeTruthy();
    // Moved to the Free plan when the paid time was over. There is nothing to pay on it.
    expect(screen.getByText('Paid time ended 1 day ago')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record a payment of eve@example.com' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Record a payment of dan@example.com' })).toBeNull();
    click('Record a payment of ann@example.com');
    click('Add 1 year');
    click('Save');
    const until = addMonths(today(), 12);
    expect(await screen.findByText(`Paid, ${daysUntil(until)} days left`)).toBeTruthy();
    expect(calls.find((call) => call.route === route)!.body).toEqual({ paidUntil: until });
    // Paying early adds to what is left.
    click('Record a payment of ben@example.com');
    expect(screen.getByLabelText<HTMLInputElement>('Paid until').value).toBe(addMonths(day(12), 1));
    click('Cancel');
    click('Record a payment of ann@example.com');
    click('Mark as not paid');
    expect(await screen.findByText('Not paid')).toBeTruthy();
  });

  it('adds months without leaving out short ones', () => {
    expect([addMonths('2027-01-31', 1), addMonths('2026-12-28', 1), addMonths('2028-02-29', 12)]).toEqual(['2027-02-28', '2027-01-28', '2029-02-28']);
  });

  it('suspends, allows again and deletes users, but not administrators', async () => {
    const user = userOf('ann@example.com');
    let users = [user, userOf('boss@example.com', { isAdmin: true })];
    const path = `/api/admin/users/${user.id}`;
    const calls = stubApi({
      ...common,
      'GET /api/admin/users': () => ({ data: { users, next: null } }),
      [`PUT ${path}/suspension`]: (init) => {
        const { suspended } = JSON.parse(String(init.body)) as { suspended: boolean };
        users = [{ ...user, isSuspended: suspended }, users[1]!];
        return { data: users[0] };
      },
      [`DELETE ${path}`]: () => {
        users = users.slice(1);
        return { data: { id: user.id } };
      },
    });
    renderAt('/admin');
    await screen.findByText('ann@example.com');
    expect(screen.queryByRole('button', { name: /(Suspend|Delete) boss/ })).toBeNull();
    click('Suspend ann@example.com');
    await answer('Cancel');
    expect(calls.some((call) => call.route.startsWith('PUT'))).toBe(false);
    click('Suspend ann@example.com');
    await answer('Suspend user');
    expect(await screen.findByText('Suspended')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Allow ann@example.com' }));
    await waitFor(() => expect(screen.queryByText('Suspended')).toBeNull());
    fireEvent.click(await screen.findByRole('button', { name: 'Delete ann@example.com' }));
    await answer('Delete user');
    await waitFor(() => expect(screen.queryByText('ann@example.com')).toBeNull());
  });

  it('creates an account and shows its password once', async () => {
    const user = userOf('ann@example.com', { isManaged: true });
    let users: AdminUser[] = [];
    const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const calls = stubApi({
      ...common,
      'GET /api/admin/users': () => ({ data: { users, next: null } }),
      'POST /api/admin/users': () => {
        users = [user];
        return { data: { user, password: 'abcd-efgh-jkmn-pqrs' } };
      },
    });
    renderAt('/admin');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a user' }));
    type('Email address', 'ann@example.com');
    type('Plan', 'pro');
    click('Create account');
    expect(await screen.findByText('abcd-efgh-jkmn-pqrs')).toBeTruthy();
    expect(calls.find((call) => call.route === 'POST /api/admin/users')!.body).toEqual({ email: 'ann@example.com', planId: 'pro' });
    expect(await screen.findByText(/^Added by an administrator/)).toBeTruthy();
    click('Copy all');
    expect(await screen.findByText('Copied')).toBeTruthy();
    expect(writeText.mock.calls[0]![0]).toContain('/sign-in\nEmail: ann@example.com\nPassword: abcd-efgh-jkmn-pqrs');
    click('Done');
    expect(screen.queryByText('abcd-efgh-jkmn-pqrs')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add a user' })).toBeTruthy();
  });

  it('replaces passwords only of accounts made by an administrator, after asking', async () => {
    const [own, managed] = [userOf('own@example.com'), userOf('ann@example.com', { isManaged: true })];
    const route = `POST /api/admin/users/${managed.id}/password`;
    const calls = stubApi({
      ...common,
      'GET /api/admin/users': { data: { users: [own, managed], next: null } },
      [route]: { data: { user: managed, password: 'abcd-efgh-jkmn-pqrs' } },
    });
    renderAt('/admin');
    await screen.findByText('own@example.com');
    expect(screen.queryByRole('button', { name: 'New password for own@example.com' })).toBeNull();
    click('New password for ann@example.com');
    await answer('Cancel');
    expect(calls.some((call) => call.route === route)).toBe(false);
    click('New password for ann@example.com');
    await answer('Make a new password');
    expect(await screen.findByText('abcd-efgh-jkmn-pqrs')).toBeTruthy();
  });
});
