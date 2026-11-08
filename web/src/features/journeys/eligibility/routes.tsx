import type { RouteObject } from 'react-router-dom';

/** E2/E4 public journeys, mounted at the root inside PublicLayout (see ../routes.tsx). */
export const eligibilityRoutes: RouteObject[] = [
  { path: 'check-eligibility', lazy: () => import('./EligibilityHub').then((m) => ({ Component: m.default })) },
  { path: 'check-eligibility/results/:id', lazy: () => import('./ResultsPage').then((m) => ({ Component: m.default })) },
  { path: 'check-eligibility/continue/:id/:slug', lazy: () => import('./ContinuePage').then((m) => ({ Component: m.default })) },
  { path: 'check-eligibility/resume', lazy: () => import('./ResumePage').then((m) => ({ Component: m.default })) },
  { path: 'check-eligibility/:category', lazy: () => import('./EligibilityForm').then((m) => ({ Component: m.default })) },
];
