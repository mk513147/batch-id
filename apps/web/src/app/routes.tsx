import type { RouteObject } from 'react-router';
import { MessagePage } from '../components/MessagePage.tsx';
import { AccountPage } from '../features/account/AccountPage.tsx';
import { DashboardPage } from '../features/account/DashboardPage.tsx';
import { PlansPage } from '../features/account/PlansPage.tsx';
import { AdminPage } from '../features/admin/AdminPage.tsx';
import { ConfirmEmailPage } from '../features/auth/ConfirmEmailPage.tsx';
import { ForgotPasswordPage } from '../features/auth/ForgotPasswordPage.tsx';
import { GoogleReturnPage } from '../features/auth/GoogleReturnPage.tsx';
import { ResetPasswordPage } from '../features/auth/ResetPasswordPage.tsx';
import { SignInPage } from '../features/auth/SignInPage.tsx';
import { SignUpPage } from '../features/auth/SignUpPage.tsx';
import { BatchPage } from '../features/uploads/BatchPage.tsx';
import { HistoryPage } from '../features/batches/HistoryPage.tsx';
import { HomePage } from '../features/home/HomePage.tsx';
import { PrivacyPage } from '../features/legal/PrivacyPage.tsx';
import { EditorPage } from '../features/photos/EditorPage.tsx';
import { BatchLayout } from '../features/workspace/BatchLayout.tsx';
import { AccountLayout } from './AccountLayout.tsx';
import { AuthLayout } from './AuthLayout.tsx';
import { RootLayout } from './RootLayout.tsx';

export const routes: RouteObject[] = [
  {
    element: <RootLayout />,
    errorElement: <MessagePage title="Something went wrong" message="Reload the page to try again." />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/privacy', element: <PrivacyPage /> },
      {
        element: <AuthLayout />,
        children: [
          { path: '/sign-in', element: <SignInPage /> },
          { path: '/sign-up', element: <SignUpPage /> },
          { path: '/forgot-password', element: <ForgotPasswordPage /> },
          { path: '/auth/confirm', element: <ConfirmEmailPage /> },
          { path: '/auth/google', element: <GoogleReturnPage /> },
          { path: '/auth/reset', element: <ResetPasswordPage /> },
        ],
      },
      {
        element: <AccountLayout />,
        children: [
          { path: '/dashboard', element: <DashboardPage /> },
          { path: '/plans', element: <PlansPage /> },
          { path: '/account', element: <AccountPage /> },
          { path: '/admin', element: <AdminPage /> },
          { path: '/batches', element: <HistoryPage /> },
          {
            path: '/batches/:batchId',
            element: <BatchLayout />,
            children: [
              { index: true, element: <BatchPage /> },
              { path: 'photos/:photoId', element: <EditorPage /> },
            ],
          },
        ],
      },
      { path: '*', element: <MessagePage title="Page not found" message="Check the address and try again." /> },
    ],
  },
];
