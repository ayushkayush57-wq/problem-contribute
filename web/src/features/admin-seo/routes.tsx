import type { RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';

const L = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: () => load().then((m) => ({ Component: m.default })),
});
const guard = (permission: string, children: RouteObject[]): RouteObject => ({
  element: <RequireAuth types={['STAFF']} permission={permission} />,
  children,
});

/** Mounted inside the admin layout at /admin/... */
export const routes: RouteObject[] = [
  guard('glossary:manage', [
    { path: 'glossary', ...L(() => import('./Glossary')) },
    { path: 'translations', ...L(() => import('./Translations')) },
  ]),
  guard('partners:view', [{ path: 'lender-pages', ...L(() => import('./LenderPages')) }]),
  { path: 'rate-tracker', ...L(() => import('./RatesAdmin')) },
];
