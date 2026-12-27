import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense } from 'react';
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { Button, TextButton } from '../components/Button.tsx';
import { ErrorNotice } from '../components/ErrorNotice.tsx';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Loading } from '../components/Loading.tsx';
import { Logo } from '../components/Logo.tsx';
import { accountQuery } from '../features/account/account-api.ts';
import { signOut } from '../features/auth/auth-api.ts';
import { useInstall } from '../features/pwa/install.ts';
import { ApiClientError } from '../lib/api-client.ts';
import { leaving } from '../lib/use-leave-guard.ts';
import { SuspendedPage } from './SuspendedPage.tsx';

const PAGES: { to: string; text: string; icon: IconName }[] = [
  { to: '/dashboard', text: 'Dashboard', icon: 'dashboard' },
  { to: '/batches', text: 'Batches', icon: 'batches' },
  { to: '/plans', text: 'Plans', icon: 'plans' },
  { to: '/account', text: 'Account', icon: 'account' },
];

const ADMIN_PAGE: (typeof PAGES)[number] = { to: '/admin', text: 'Admin', icon: 'admin' };

/** A bar at the bottom of phones, within reach of the thumb, and part of the header on wider screens. */
function MainNavigation({ isAdmin }: { isAdmin: boolean }) {
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-20 grid auto-cols-fr grid-flow-col border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:static md:flex md:gap-1 md:border-0 md:pb-0"
    >
      {(isAdmin ? [...PAGES, ADMIN_PAGE] : PAGES).map(({ to, text, icon }) => (
        <NavLink
          key={to}
          to={to}
          className={({ isActive }) =>
            `flex min-h-14 flex-col items-center justify-center gap-0.5 text-[0.8125rem] font-semibold transition-colors duration-150 md:min-h-11 md:rounded-control md:px-3.5 md:text-base ${
              isActive ? 'text-cobalt md:bg-sky md:text-ink' : 'text-graphite hover:text-ink md:hover:bg-mist'
            }`
          }
        >
          <Icon name={icon} className="size-5 md:hidden" />
          {text}
        </NavLink>
      ))}
    </nav>
  );
}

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
      leaving.giveUp();
      await navigate('/', { replace: true });
      queryClient.clear();
    },
  });

  const signOutAfterAsking = async () => {
    if (await leaving.ask()) leave.mutate();
  };

  const signedOut = account.error instanceof ApiClientError && account.error.code === 'UNAUTHENTICATED';
  // Photos being worked on exist only in this tab, so it must not move on while there are any.
  const keepPage = signedOut && account.data !== undefined && leaving.losesWork();
  if (signedOut && !keepPage) {
    return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
  }
  if (account.error instanceof ApiClientError && account.error.code === 'ACCOUNT_SUSPENDED') {
    return <SuspendedPage signingOut={leave.isPending} onSignOut={() => leave.mutate()} />;
  }
  if (!account.data) {
    return (
      <main className="page flex min-h-dvh flex-col items-start justify-center gap-4 py-16">
        {account.error ? (
          <>
            <ErrorNotice error={account.error} />
            <Button busy={account.isFetching && 'Trying again…'} onClick={() => account.refetch()}>Try again</Button>
          </>
        ) : (
          <Loading>Loading your account…</Loading>
        )}
      </main>
    );
  }

  return (
    <>
      <header className="border-b border-line">
        <div className="page flex min-h-18 flex-wrap items-center gap-x-6">
          <Logo to="/dashboard" />
          <MainNavigation isAdmin={account.data.isAdmin} />
          <div className="ml-auto flex items-center gap-x-5">
            <span className="hidden max-w-64 truncate text-graphite lg:block" title={account.data.email}>
              {account.data.email}
            </span>
            {install && (
              <button type="button" className="text-link min-h-11" onClick={install}>
                Install app
              </button>
            )}
            <TextButton busy={leave.isPending && 'Signing out…'} onClick={() => void signOutAfterAsking()}>
              Sign out
            </TextButton>
          </div>
        </div>
      </header>
      {/* Leaves room for the bar at the bottom of phones. */}
      <main className="page pt-8 pb-32 md:pt-12 md:pb-20">
        {keepPage && (
          <p role="alert" className="mb-6 rounded-control bg-butter px-4 py-3 font-medium text-pretty">
            You have been signed out. Your photos are still here.{' '}
            <a className="text-link" href="/sign-in" target="_blank" rel="noreferrer">
              Sign in in a new tab
            </a>
            , then come back to this one and save them.
          </p>
        )}
        {leave.error && (
          <div className="mb-6">
            <ErrorNotice error={leave.error} />
          </div>
        )}
        <Suspense fallback={<Loading>Loading…</Loading>}>
          <Outlet />
        </Suspense>
      </main>
    </>
  );
}
