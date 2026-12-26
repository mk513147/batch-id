// First, because it must run before any schema is created.
import './app/zod-setup.ts';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { createQueryClient } from './app/query-client.ts';
import { routes } from './app/routes.tsx';
import { watchForInstallOffer } from './features/pwa/install.ts';
import { OfflineNotice } from './features/pwa/OfflineNotice.tsx';
import { UpdateNotice } from './features/pwa/UpdateNotice.tsx';
import './index.css';

watchForInstallOffer();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={createQueryClient()}>
      <OfflineNotice />
      <UpdateNotice />
      <RouterProvider router={createBrowserRouter(routes)} />
    </QueryClientProvider>
  </StrictMode>,
);
