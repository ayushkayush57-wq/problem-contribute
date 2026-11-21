import type { RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';

const lazyPage = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: () => load().then((m) => ({ Component: m.default })),
});

/** Mounted under /admin (AdminLayout supplies the shell and the STAFF guard). */
export const routes: RouteObject[] = [
  {
    element: <RequireAuth types={['STAFF']} permission="eligibility:rules_view" />,
    children: [
      { path: 'eligibility', ...lazyPage(() => import('./RulesList')) },
      { path: 'eligibility/:id', ...lazyPage(() => import('./RuleEditor')) },
    ],
  },
];
