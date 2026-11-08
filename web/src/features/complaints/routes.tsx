import type { RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';

const lazyPage = (load: () => Promise<{ default: React.ComponentType }>) => ({ lazy: () => load().then((m) => ({ Component: m.default })) });

/** Public pages, mounted inside PublicLayout (before the CMS catch-all). */
export const publicRoutes: RouteObject[] = [
  { path: 'complaints', ...lazyPage(() => import('./pages/ComplaintsHome')) },
  { path: 'complaints/new', ...lazyPage(() => import('./pages/FileComplaint')) },
  { path: 'complaints/track', ...lazyPage(() => import('./pages/TrackComplaint')) },
  { path: 'complaints/transparency', ...lazyPage(() => import('./pages/Transparency')) },
];

/** Children of the /account layout. */
export const accountRoutes: RouteObject[] = [
  { path: 'complaints', ...lazyPage(() => import('./pages/MyComplaints')) },
  { path: 'complaints/:id', ...lazyPage(() => import('./pages/MyComplaintDetail')) },
];

/** Children of the /admin layout. */
export const adminRoutes: RouteObject[] = [
  { element: <RequireAuth types={['STAFF']} permission="complaints:manage" />, children: [{ path: 'complaints', ...lazyPage(() => import('./pages/ComplaintsAdmin')) }] },
];
