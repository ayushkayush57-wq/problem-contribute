import type { RouteObject } from 'react-router-dom';

export const routes: RouteObject[] = [
  {
    path: 'privacy/erasure',
    lazy: () => import('./ErasurePage').then((m) => ({ Component: m.default })),
  },
];
