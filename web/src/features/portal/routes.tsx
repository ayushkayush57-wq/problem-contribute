import { Navigate, useLocation, type RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';
import { PortalLayout } from './PortalLayout';

const page = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: () => load().then((m) => ({ Component: m.default })),
});

/** The API emails `${PUBLIC_BASE_URL}/reset-password?token=…`; the reset screen lives under /portal. Keep the token. */
function LegacyResetLink() {
  const { search } = useLocation();
  return <Navigate to={`/portal/reset-password${search}`} replace />;
}

/** Mounted at the router root: public auth pages plus the guarded `/portal/*` tree. */
export const routes: RouteObject[] = [
  { path: '/portal/login', ...page(() => import('./pages/Login')) },
  { path: '/portal/register', ...page(() => import('./pages/Register')) },
  { path: '/portal/forgot-password', ...page(() => import('./pages/ForgotPassword')) },
  { path: '/reset-password', element: <LegacyResetLink /> },
  { path: '/portal/reset-password', ...page(() => import('./pages/ResetPassword')) },
  {
    path: '/portal',
    element: <RequireAuth types={['AFFILIATE', 'INFLUENCER']} />,
    children: [
      {
        element: <PortalLayout />,
        children: [
          { index: true, element: <Navigate to="/portal/dashboard" replace /> },
          { path: 'dashboard', ...page(() => import('./pages/Dashboard')) },
          { path: 'verification', ...page(() => import('./pages/Verification')) },
          { path: 'campaigns', ...page(() => import('./pages/Campaigns')) },
          { path: 'content', ...page(() => import('./pages/Content')) },
          { path: 'links', ...page(() => import('./pages/Links')) },
          { path: 'leads', ...page(() => import('./pages/Leads')) },
          { path: 'insights', ...page(() => import('./pages/Insights')) },
          { path: 'postback', ...page(() => import('./pages/Postback')) },
          { path: 'commissions', ...page(() => import('./pages/Commissions')) },
          { path: 'payouts', ...page(() => import('./pages/Payouts')) },
          { path: 'disputes', ...page(() => import('./pages/Disputes')) },
          { path: 'notifications', ...page(() => import('./pages/Notifications')) },
          { path: 'security', ...page(() => import('./pages/Security')) },
          { path: 'support', ...page(() => import('./pages/Support')) },
          { path: 'support/:id', ...page(() => import('./pages/Support')) },
          { path: '*', element: <Navigate to="/portal/dashboard" replace /> },
        ],
      },
    ],
  },
];
