import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Button } from '../components/Button.tsx';
import { ErrorNotice } from '../components/ErrorNotice.tsx';
import { accountQuery } from '../features/account/account-api.ts';
import { signOut } from '../features/auth/auth-api.ts';
import { useInstall } from '../features/pwa/install.ts';
import { ApiClientError } from '../lib/api-client.ts';

const navClass = ({ isActive }: { isActive: boolean }) => (isActive ? 'font-semibold' : 'text-blue-700 underline');

/** Shows its pages only to signed-in users. The API enforces access; this only chooses what to display. */
export function AccountLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const install = useInstall();
  const account = useQuery(accountQuery);
  const leave = useMutation({
    mutationFn: signOut,
    onSuccess: async () => {
      await navigate('/', { replace: true });
      queryClient.clear();
    },
  });

  if (account.error instanceof ApiClientError && account.error.code === 'UNAUTHENTICATED') {
    return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
  }
  if (!account.data) {
    return (
      <main className="mx-auto max-w-4xl space-y-4 p-6">
        {account.error ? (
          <>
            <ErrorNotice error={account.error} />
            <Button onClick={() => account.refetch()}>Try again</Button>
          </>
        ) : (
          <p role="status">Loading your account…</p>
        )}
      </main>
    );
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <Link to="/dashboard" className="font-semibold">
          Batch ID
        </Link>
        <nav className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Main">
          <NavLink to="/dashboard" className={navClass}>
            Dashboard
          </NavLink>
          <NavLink to="/batches" end className={navClass}>
            Batches
          </NavLink>
          <NavLink to="/plans" className={navClass}>
            Plans
          </NavLink>
          <NavLink to="/account" className={navClass}>
            Account
          </NavLink>
        </nav>
        <span className="ml-auto break-all text-slate-600">{account.data.email}</span>
        {install && (
          <button type="button" className="text-blue-700 underline" onClick={install}>
            Install app
          </button>
        )}
        <button type="button" className="text-blue-700 underline" disabled={leave.isPending} onClick={() => leave.mutate()}>
          Sign out
        </button>
      </header>
      <main className="mt-8">
        {leave.error && <ErrorNotice error={leave.error} />}
        <Suspense fallback={<p role="status">Loading…</p>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
