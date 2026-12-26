import { Outlet, ScrollRestoration } from 'react-router';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';

/** Around every page: opens each at the top, and shows questions such as "Delete this batch?". */
export function RootLayout() {
  return (
    <>
      <Outlet />
      <ConfirmDialog />
      <ScrollRestoration />
    </>
  );
}
