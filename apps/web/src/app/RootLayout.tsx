import { Outlet, ScrollRestoration } from 'react-router';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { ProgressLine } from '../components/ProgressLine.tsx';

/** Around every page: opens each at the top, and shows questions such as "Delete this batch?". */
export function RootLayout() {
  return (
    <>
      <ProgressLine />
      <Outlet />
      <ConfirmDialog />
      <ScrollRestoration />
    </>
  );
}
