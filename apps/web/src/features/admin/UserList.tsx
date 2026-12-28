import type { AdminUser, Plan } from '@batch-id/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button, TextButton } from '../../components/Button.tsx';
import { ErrorNotice } from '../../components/ErrorNotice.tsx';
import { Loading } from '../../components/Loading.tsx';
import { Meter } from '../../components/Meter.tsx';
import { Spinner } from '../../components/Spinner.tsx';
import { confirm } from '../../lib/confirm.ts';
import { formatDateTime } from '../../lib/format.ts';
import { accountQuery, plansQuery } from '../account/account-api.ts';
import { AddUser } from './AddUser.tsx';
import { ADMIN_KEY, assignPlan, deleteUser, replacePassword, suspendUser, usersQuery } from './admin-api.ts';
import { NewPassword } from './NewPassword.tsx';
import { Payment } from './Payment.tsx';

const TYPING_PAUSE_MS = 300;

/** All users, newest first, with a search by email address. */
export function UserList() {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const list = useInfiniteQuery(usersQuery(search));
  const plans = useQuery(plansQuery);
  const users = list.data?.pages.flatMap((page) => page.users);
  const error = list.error ?? plans.error;
  return (
    <section aria-labelledby="users-heading" className="mt-14">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <h2 id="users-heading" className="text-2xl font-bold tracking-tight">
          Users
        </h2>
        <div className="relative w-full sm:w-80">
          <input
            type="search"
            aria-label="Search by email"
            placeholder="Search by email"
            className="field pr-11"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {list.isPlaceholderData && <Spinner className="absolute top-3.5 right-3.5 size-5 bg-white text-cobalt" />}
        </div>
      </div>
      {plans.data && (
        <div className="mb-6">
          <AddUser plans={plans.data} />
        </div>
      )}
      {error && <ErrorNotice error={error} />}
      {!error && !(users && plans.data) && <Loading>Loading users…</Loading>}
      {users?.length === 0 && (
        <p className="rounded-panel border-2 border-dashed border-line p-8 text-center text-graphite">
          {search ? 'No email address contains this.' : 'Nobody has signed in yet.'}
        </p>
      )}
      {users && users.length > 0 && plans.data && (
        <ul className="border-t border-line">
          {users.map((user) => (
            <UserRow key={user.id} user={user} plans={plans.data} />
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <Button
          look="quiet"
          className="mt-6"
          busy={list.isFetchingNextPage && 'Loading…'}
          onClick={() => void list.fetchNextPage()}
        >
          Show more users
        </Button>
      )}
    </section>
  );
}

function UserRow({ user, plans }: { user: AdminUser; plans: Plan[] }) {
  const queryClient = useQueryClient();
  // Still pending until the new figures are here, so the row never shows the old state again.
  const refresh = () =>
    Promise.all([ADMIN_KEY, accountQuery.queryKey].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  const assign = useMutation({ mutationFn: assignPlan, onSuccess: refresh });
  const suspend = useMutation({ mutationFn: suspendUser, onSuccess: refresh });
  const remove = useMutation({ mutationFn: deleteUser, onSuccess: refresh });
  const askToSuspend = async () => {
    const sure = await confirm({
      title: 'Suspend this user?',
      text: `${user.email} can no longer use Batch ID or open their photos, until you allow it again. Their photos still expire as usual.`,
      yes: 'Suspend user',
      danger: true,
    });
    if (sure) suspend.mutate({ userId: user.id, suspended: true });
  };
  const askToDelete = async () => {
    const sure = await confirm({
      title: 'Delete this user for good?',
      text: `The account of ${user.email} and all its photos are deleted. This cannot be undone. They can create a new account later. To keep someone out, suspend them instead.`,
      yes: 'Delete user',
      danger: true,
    });
    if (sure) remove.mutate(user.id);
  };
  const renew = useMutation({ mutationFn: replacePassword });
  const askToRenew = async () => {
    const sure = await confirm({
      title: 'Give this user a new password?',
      text: `The current password of ${user.email} stops working at once. You get the new one to send them.`,
      yes: 'Make a new password',
    });
    if (sure) renew.mutate(user.id);
  };
  const choose = async (planId: string) => {
    const plan = plans.find((option) => option.id === planId)!;
    const sure = await confirm({
      title: `Move this user to the ${plan.name} plan?`,
      text: `${user.email} can then save ${plan.maxImagesPerPeriod.toLocaleString()} photos a month, up to ${plan.maxImagesPerBatch} in a batch. Photos already used this month still count.`,
      yes: 'Change plan',
    });
    if (sure) assign.mutate({ userId: user.id, planId });
  };
  const isPaidPlan = plans.some((plan) => plan.id === user.planId && (plan.prices.inr.month > 0 || plan.prices.usd.month > 0));
  const error = assign.error ?? suspend.error ?? remove.error ?? renew.error;
  return (
    <li className="grid gap-x-6 gap-y-3 border-b border-line py-5 md:grid-cols-12 md:items-center">
      <div className="min-w-0 md:col-span-5">
        <p className="flex items-center gap-2.5">
          <span className="truncate font-semibold" title={user.email}>
            {user.email}
          </span>
          {user.isAdmin && <span className="shrink-0 rounded-full bg-sky px-2.5 py-0.5 text-sm font-semibold">Admin</span>}
          {user.isSuspended && (
            <span className="shrink-0 rounded-full bg-red-50 px-2.5 py-0.5 text-sm font-semibold text-red-800">Suspended</span>
          )}
        </p>
        <p className="text-sm text-graphite">
          {user.isManaged ? 'Added by an administrator' : 'Joined'} {formatDateTime(user.joinedAt)}
        </p>
        {(isPaidPlan || user.paidUntil) && <Payment user={user} canRecord={isPaidPlan} onRecorded={refresh} />}
      </div>
      <div className="md:col-span-4">
        <p className="tabular-nums">
          {user.used.toLocaleString()} of {user.maxImagesPerPeriod.toLocaleString()} photos this month
        </p>
        <Meter label={`Photos used by ${user.email}`} value={user.used} max={user.maxImagesPerPeriod} className="mt-1.5 w-full" />
        <p className="mt-1.5 text-sm text-graphite">
          {user.openBatches === 0 ? 'No open batches' : user.openBatches === 1 ? '1 open batch' : `${user.openBatches} open batches`}
        </p>
      </div>
      <div className="md:col-span-3">
        <div className="flex items-center gap-3">
          <select
            aria-label={`Plan of ${user.email}`}
            className="field"
            value={assign.isPending ? assign.variables.planId : user.planId}
            disabled={assign.isPending}
            onChange={(event) => void choose(event.target.value)}
          >
            {plans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.name}
              </option>
            ))}
            {/* A plan that is no longer offered. */}
            {!plans.some((plan) => plan.id === user.planId) && <option value={user.planId}>{user.planId}</option>}
          </select>
          {assign.isPending && <Spinner className="size-5 text-cobalt" />}
        </div>
        {assign.isPending && (
          <p role="status" className="mt-1.5 text-sm text-graphite">
            Changing the plan…
          </p>
        )}
        {!user.isAdmin && (
          <div className="flex flex-wrap gap-x-5">
            <TextButton
              className="text-sm"
              aria-label={suspend.isPending ? undefined : `${user.isSuspended ? 'Allow' : 'Suspend'} ${user.email}`}
              disabled={remove.isPending}
              busy={suspend.isPending && 'Saving…'}
              onClick={() => (user.isSuspended ? suspend.mutate({ userId: user.id, suspended: false }) : void askToSuspend())}
            >
              {user.isSuspended ? 'Allow again' : 'Suspend'}
            </TextButton>
            <TextButton
              className="text-sm text-red-800"
              aria-label={remove.isPending ? undefined : `Delete ${user.email}`}
              disabled={suspend.isPending}
              busy={remove.isPending && 'Deleting…'}
              onClick={() => void askToDelete()}
            >
              Delete
            </TextButton>
            {user.isManaged && (
              <TextButton
                className="text-sm"
                aria-label={renew.isPending ? undefined : `New password for ${user.email}`}
                busy={renew.isPending && 'Making a new password…'}
                onClick={() => void askToRenew()}
              >
                New password
              </TextButton>
            )}
          </div>
        )}
      </div>
      {error && (
        <div className="md:col-span-12">
          <ErrorNotice error={error} />
        </div>
      )}
      {renew.data && (
        <div className="md:col-span-12">
          <NewPassword result={renew.data} onClose={renew.reset} />
        </div>
      )}
    </li>
  );
}
