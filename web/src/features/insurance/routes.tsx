import type { RouteObject } from 'react-router-dom';

/** Mounted at the root inside PublicLayout (via journeys/routes). */
export const routes: RouteObject[] = [
  { path: 'insurance/quote/:vertical', lazy: () => import('./QuotePage').then((m) => ({ Component: m.default })) },
  { path: 'insurance/quote/:vertical/results/:publicId', lazy: () => import('./ResultsPage').then((m) => ({ Component: m.default })) },
];
