import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router-dom';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/router/router';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/plus-jakarta-sans/wght.css';
import './styles/index.css';

import { registerServiceWorker } from './lib/pwa/push';

createRoot(document.getElementById('root')!).render(
  <StrictMode><AppProviders><RouterProvider router={router} /></AppProviders></StrictMode>,
);

// Installable shell + offline fallback. Production only (keeps dev HMR clean); the app works without it.
if (import.meta.env.PROD) void registerServiceWorker();
