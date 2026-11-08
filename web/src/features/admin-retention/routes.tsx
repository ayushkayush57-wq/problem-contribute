import type { RouteObject } from 'react-router-dom';

/** Mounted under /admin (wave 2 C). Permission gating comes from ADMIN_NAV (`advisor:work`, `fraud:review`). */
export const routes: RouteObject[] = [
  { path: 'advisor', lazy: () => import('./AdvisorPage').then((m) => ({ Component: m.default })) },
  { path: 'fraud', lazy: () => import('./FraudPage').then((m) => ({ Component: m.default })) },
];
