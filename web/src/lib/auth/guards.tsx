import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import type { PrincipalType } from './session';
import { PageSpinner } from '@/components/feedback/feedback';
import { ShieldAlert } from 'lucide-react';

const LOGIN: Record<PrincipalType, string> = { STAFF: '/admin/login', CUSTOMER: '/login', AFFILIATE: '/portal/login', INFLUENCER: '/portal/login', PARTNER: '/partner/login' };
/** UX gate only. Every API call is re-authorised by the backend. */
export function RequireAuth({ types, permission }: { types: PrincipalType[]; permission?: string | string[] }) {
  const { status, principal, can, staff } = useAuth();
  const loc = useLocation();
  if (status === 'loading') return <PageSpinner />;
  if (status === 'anonymous' || !principal) return <Navigate to={LOGIN[types[0]!]} replace state={{ from: loc.pathname + loc.search }} />;
  if (!types.includes(principal.type)) return <Navigate to={LOGIN[types[0]!]} replace />;
  if (principal.type === 'STAFF' && !staff) return <PageSpinner />;
  if (permission && !can(permission)) return <Forbidden />;
  return <Outlet />;
}
export const Forbidden = () => (
  <div className="mx-auto max-w-md py-24 text-center" role="alert">
    <ShieldAlert className="mx-auto mb-4 size-10 text-warning" aria-hidden />
    <h1 className="text-xl font-bold">You don’t have access to this page</h1>
    <p className="mt-2 text-sm text-muted">Ask an administrator to grant the required permission.</p>
  </div>
);
/** Hide an action when the viewer lacks the permission (the server still enforces it). */
export function Can({ perm, children, fallback = null }: { perm: string | string[]; children: React.ReactNode; fallback?: React.ReactNode }) {
  const { can } = useAuth(); return <>{can(perm) ? children : fallback}</>;
}
