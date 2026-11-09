import { Suspense, lazy } from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';
import { PageSpinner } from '@/components/feedback/feedback';
import { routes as publicRoutes } from '@/features/public/routes';
import { routes as journeyRoutes } from '@/features/journeys/routes';
import { PublicLayout } from '@/app/layouts/PublicLayout';
import { routes as accountRoutes } from '@/features/account/routes';
import { routes as portalRoutes } from '@/features/portal/routes';
import { routes as catalogRoutes } from '@/features/admin-catalog/routes';
import { routes as crmRoutes } from '@/features/admin-crm/routes';
import { routes as growthRoutes } from '@/features/admin-growth/routes';
import { routes as partnerPortalRoutes } from '@/features/partner-portal/routes';
import { routes as partnerOpsRoutes } from '@/features/partner-ops/routes';
import { routes as analyticsRoutes } from '@/features/admin-analytics/routes';
import { routes as seoAdminRoutes } from '@/features/admin-seo/routes';
import { routes as eligibilityAdminRoutes } from '@/features/admin-eligibility/routes';
import { adminRoutes as complaintAdminRoutes } from '@/features/complaints/routes';
import { routes as retentionAdminRoutes } from '@/features/admin-retention/routes';
import { routes as chatbotAdminRoutes } from '@/features/admin-chatbot/routes';
import { routes as privacyAdminRoutes } from '@/features/admin-privacy/routes';
import { publicRoutes as vaultPublicRoutes } from '@/features/vault/routes';
import { routes as vaultAdminRoutes } from '@/features/admin-vault/routes';

const AdminLogin = lazy(() => import('@/features/auth/AdminLogin'));
const AdminLayout = lazy(() => import('@/app/layouts/AdminLayout').then((m) => ({ default: m.AdminLayout })));
const NotFound = lazy(() => import('@/features/auth/NotFound'));
const S = (n: React.ReactNode) => <Suspense fallback={<PageSpinner />}>{n}</Suspense>;

/** Each feature area owns a `routes.tsx` that exports RouteObject[] (lazy pages). Admin/portal/account trees are mounted under their own layout + guard here. */
const routes: RouteObject[] = [
  { element: <PublicLayout />, children: [...publicRoutes, ...journeyRoutes, ...vaultPublicRoutes] },
  { path: '/admin/login', element: S(<AdminLogin />) },
  {
    path: '/admin', element: <RequireAuth types={['STAFF']} />,
    children: [{ element: S(<AdminLayout />), children: [...catalogRoutes, ...crmRoutes, ...growthRoutes, ...partnerOpsRoutes, ...analyticsRoutes, ...seoAdminRoutes, ...eligibilityAdminRoutes, ...complaintAdminRoutes, ...retentionAdminRoutes, ...chatbotAdminRoutes, ...privacyAdminRoutes, ...vaultAdminRoutes] }],
  },
  ...portalRoutes,
  ...partnerPortalRoutes,
  ...accountRoutes,
  { path: '/dashboard', element: <Navigate to="/account" replace /> },
  { path: '*', element: S(<NotFound />) },
];
export const router = createBrowserRouter(routes);
