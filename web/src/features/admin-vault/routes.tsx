import type { RouteObject } from 'react-router-dom';

const L = (loader: () => Promise<Record<string, unknown>>): Pick<RouteObject, 'lazy'> => ({
  lazy: () => loader().then((m) => ({ Component: m.default as never })),
});

export const routes: RouteObject[] = [
  { path: 'vault', ...L(() => import('./VaultAdminPage')) },
  { path: 'employer-verification', ...L(() => import('./EmployerQueuePage')) },
];
