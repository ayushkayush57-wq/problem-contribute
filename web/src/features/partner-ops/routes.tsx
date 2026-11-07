import type { RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';

const lazyPage = (load: () => Promise<{ default: React.ComponentType }>) => ({ lazy: () => load().then((m) => ({ Component: m.default })) });
const guard = (permission: string, children: RouteObject[]): RouteObject => ({ element: <RequireAuth types={['STAFF']} permission={permission} />, children });

/** Mounted under /admin (children of AdminLayout). */
export const routes: RouteObject[] = [
  guard('partners:portal_manage', [
    { path: 'partner-ops', ...lazyPage(() => import('./pages/Overview')) },
    { path: 'partner-ops/users', ...lazyPage(() => import('./pages/Users')) },
    { path: 'partner-ops/keys', ...lazyPage(() => import('./pages/Keys')) },
    { path: 'partner-ops/invoices', ...lazyPage(() => import('./pages/Invoices')) },
    { path: 'partner-ops/recon', ...lazyPage(() => import('./pages/Recon')) },
  ]),
  guard('feeds:manage', [{ path: 'partner-ops/feeds', ...lazyPage(() => import('./pages/Feeds')) }]),
];
