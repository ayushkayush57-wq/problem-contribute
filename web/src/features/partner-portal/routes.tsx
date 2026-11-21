import { Navigate, type RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';
import PartnerLayout from './PartnerLayout';

const page = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: () => load().then((m) => ({ Component: m.default })),
});

/** Mounted at the router root: public `/partner/login` plus the guarded `/partner/*` tree (PARTNER principals only). */
export const routes: RouteObject[] = [
  { path: '/partner/login', ...page(() => import('./Login')) },
  {
    path: '/partner',
    element: <RequireAuth types={['PARTNER']} />,
    children: [
      {
        element: <PartnerLayout />,
        children: [
          { index: true, element: <Navigate to="/partner/dashboard" replace /> },
          { path: 'dashboard', ...page(() => import('./pages/Dashboard')) },
          { path: 'leads', ...page(() => import('./pages/Leads')) },
          { path: 'leads/:ref', ...page(() => import('./pages/LeadDetail')) },
          { path: 'sla', ...page(() => import('./pages/Sla')) },
          { path: 'products', ...page(() => import('./pages/Products')) },
          { path: 'feeds', ...page(() => import('./pages/Feeds')) },
          { path: 'integration', ...page(() => import('./pages/Integration')) },
          { path: 'invoices', ...page(() => import('./pages/Invoices')) },
          { path: 'statements', ...page(() => import('./pages/Statements')) },
          { path: 'team', ...page(() => import('./pages/Team')) },
          { path: 'reviews', ...page(() => import('./pages/Reviews')) },
          { path: '*', element: <Navigate to="/partner/dashboard" replace /> },
        ],
      },
    ],
  },
];
