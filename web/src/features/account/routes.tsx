import type { RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';
import AccountLayout from './AccountLayout';
import { accountRoutes as complaintRoutes } from '@/features/complaints/routes';


/** Mounted at the root of the router (not inside PublicLayout). Customers only. */
export const routes: RouteObject[] = [
  {
    path: '/account', element: <RequireAuth types={['CUSTOMER']} />,
    children: [{
      element: <AccountLayout />,
      children: [
        { index: true, lazy: () => import('./pages/Overview').then((m) => ({ Component: m.default })) },
        { path: 'profile', lazy: () => import('./pages/Profile').then((m) => ({ Component: m.default })) },
        { path: 'saved', lazy: () => import('./pages/Saved').then((m) => ({ Component: m.default })) },
        { path: 'enquiries', lazy: () => import('./pages/Enquiries').then((m) => ({ Component: m.default })) },
        { path: 'applications', lazy: () => import('./pages/Applications').then((m) => ({ Component: m.default })) },
        { path: 'applications/:id', lazy: () => import('./pages/ApplicationDetail').then((m) => ({ Component: m.default })) },
        { path: 'reviews', lazy: () => import('./pages/Reviews').then((m) => ({ Component: m.default })) },
        { path: 'callbacks', lazy: () => import('./pages/Callbacks').then((m) => ({ Component: m.default })) },
        { path: 'referral', lazy: () => import('./pages/Referral').then((m) => ({ Component: m.default })) },
        { path: 'applications/:id/journey', lazy: () => import('@/features/journey/JourneyPage').then((m) => ({ Component: m.default })) },
        { path: 'credit', lazy: () => import('@/features/credit/CreditPage').then((m) => ({ Component: m.default })) },
        { path: 'credit/report', lazy: () => import('@/features/credit/ReportPrint').then((m) => ({ Component: m.default })) },
        { path: 'simulated-provider', lazy: () => import('@/features/journey/SimulatedProvider').then((m) => ({ Component: m.default })) },
        { path: 'privacy', lazy: () => import('./pages/Privacy').then((m) => ({ Component: m.default })) },
        { path: 'notifications', lazy: () => import('./pages/Notifications').then((m) => ({ Component: m.default })) },
        { path: 'support', lazy: () => import('./pages/Support').then((m) => ({ Component: m.default })) },
        { path: 'support/:id', lazy: () => import('./pages/Support').then((m) => ({ Component: m.default })) },
        { path: 'security', lazy: () => import('./pages/Security').then((m) => ({ Component: m.default })) },
        ...complaintRoutes,
        { path: 'policies', lazy: () => import('@/features/retention/PoliciesPage').then((m) => ({ Component: m.default })) },
        { path: 'loans', lazy: () => import('@/features/retention/LoansPage').then((m) => ({ Component: m.default })) },
        { path: 'vault', lazy: () => import('@/features/vault/VaultPage').then((m) => ({ Component: m.default })) },
      ],
    }],
  },
];
