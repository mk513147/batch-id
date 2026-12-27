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
import { ADMIN_KEY, assignPlan, replacePassword, usersQuery } from './admin-api.ts';
import { NewPassword } from './NewPassword.tsx';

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
  const assign = useMutation({
    mutationFn: assignPlan,
    // Still pending until the new figures are here, so the row never shows the old plan again.
    onSuccess: () =>
      Promise.all([ADMIN_KEY, accountQuery.queryKey].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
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
  return (
    <li className="grid gap-x-6 gap-y-3 border-b border-line py-5 md:grid-cols-12 md:items-center">
      <div className="min-w-0 md:col-span-5">
        <p className="flex items-center gap-2.5">
          <span className="truncate font-semibold" title={user.email}>
            {user.email}
          </span>
          {user.isAdmin && <span className="shrink-0 rounded-full bg-sky px-2.5 py-0.5 text-sm font-semibold">Admin</span>}
        </p>
        <p className="text-sm text-graphite">
          {user.isManaged ? 'Added by an administrator' : 'Joined'} {formatDateTime(user.joinedAt)}
        </p>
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
        {user.isManaged && !user.isAdmin && (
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
      {(assign.error ?? renew.error) && (
        <div className="md:col-span-12">
          <ErrorNotice error={assign.error ?? renew.error} />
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
