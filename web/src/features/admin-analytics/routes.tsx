import type { RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';

const lazyPage = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: () => load().then((m) => ({ Component: m.default })),
});
const guard = (permission: string, children: RouteObject[]): RouteObject => ({
  element: <RequireAuth types={['STAFF']} permission={permission} />,
  children,
});

/** Mounted under /admin (children of AdminLayout). */
export const routes: RouteObject[] = [
  guard('reports:view', [{ path: 'analytics', ...lazyPage(() => import('./Analytics')) }]),
  guard('experiments:manage', [
    { path: 'experiments', ...lazyPage(() => import('./Experiments')) },
  ]),
];
