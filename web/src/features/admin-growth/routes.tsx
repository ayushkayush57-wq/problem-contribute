import type { RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';

const lazyPage = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: () => load().then((m) => ({ Component: m.default })),
});
const guard = (permission: string, children: RouteObject[]): RouteObject => ({
  element: <RequireAuth types={['STAFF']} permission={permission} />,
  children,
});

export const routes: RouteObject[] = [
  guard('publishers:view', [
    { path: 'publishers', ...lazyPage(() => import('./PublishersList')) },
    { path: 'publishers/:id', ...lazyPage(() => import('./PublisherDetail')) },
  ]),
  guard('campaigns:view', [
    { path: 'campaigns', ...lazyPage(() => import('./CampaignsList')) },
    { path: 'campaigns/:id', ...lazyPage(() => import('./CampaignDetail')) },
  ]),
  guard('campaigns:create', [
    { path: 'campaigns/new', ...lazyPage(() => import('./CampaignForm')) },
    { path: 'campaigns/:id/edit', ...lazyPage(() => import('./CampaignForm')) },
  ]),
  guard('conversions:view', [
    { path: 'conversions', ...lazyPage(() => import('./Conversions')) },
    { path: 'attribution', ...lazyPage(() => import('./Attribution')) },
  ]),
  guard('commissions:view', [
    { path: 'commissions', ...lazyPage(() => import('./Commissions')) },
    { path: 'commissions/:id', ...lazyPage(() => import('./CommissionDetail')) },
    { path: 'commission-rules', ...lazyPage(() => import('./CommissionRules')) },
  ]),
  guard('payouts:view', [{ path: 'payouts', ...lazyPage(() => import('./Payouts')) }]),
  guard('approvals:view', [
    { path: 'approvals', ...lazyPage(() => import('./Approvals')) },
    { path: 'approvals/:id', ...lazyPage(() => import('./ApprovalDetail')) },
  ]),
  guard('finance:reports', [{ path: 'finance', ...lazyPage(() => import('./Finance')) }]),
];
