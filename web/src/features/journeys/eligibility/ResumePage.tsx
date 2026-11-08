import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useQuery } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate } from '@/lib/formatting';
import { resumeDraft } from './api';

const STAGE: Record<string, string> = { OFFER_SELECTED: 'Offer chosen', DETAILS: 'Details', KYC: 'Identity check', DOCUMENTS: 'Documents', REVIEW: 'Review', SUBMITTED: 'Submitted' };

/** Resume link target: works after OTP sign-in, only for the customer who owns the draft. */
export default function ResumePage() {
  const [sp] = useSearchParams();
  const token = sp.get('token') ?? '';
  const loc = useLocation();
  const { status, principal } = useAuth();
  const isCustomer = status === 'authenticated' && principal?.type === 'CUSTOMER';
  const q = useQuery({ queryKey: ['elig', 'resume', token], queryFn: () => resumeDraft(token), enabled: isCustomer && !!token, retry: false });

  if (!token) return <div className="mx-auto max-w-lg px-4 py-12"><EmptyState title="This link is incomplete" action={<Button asChild><Link to="/account/applications">My applications</Link></Button>} /></div>;
  if (status === 'loading') return <div className="mx-auto max-w-lg px-4 py-12"><Skeleton className="h-40" /></div>;
  if (!isCustomer) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <Helmet><title>Resume your application · Fincaploan</title><meta name="robots" content="noindex,nofollow" /><meta name="referrer" content="no-referrer" /></Helmet>
        <Card className="p-6 sm:p-8">
          <h1 className="text-2xl font-extrabold">Sign in to resume</h1>
          <p className="mt-2 text-sm text-muted">Sign in with the mobile number you used so we can confirm this application is yours.</p>
          <Button asChild className="mt-5 w-full"><Link to="/login" state={{ from: loc.pathname + loc.search }}>Sign in with mobile OTP</Link></Button>
        </Card>
      </div>
    );
  }
  if (q.isLoading) return <div className="mx-auto max-w-lg space-y-3 px-4 py-12" aria-busy="true"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-32" /></div>;
  if (q.isError) return <div className="mx-auto max-w-lg px-4 py-12">{q.error instanceof ApiError && q.error.status === 404 ? <EmptyState title="We could not find this application" body="The link may have expired, or it belongs to a different account. Check you are signed in with the right mobile number." action={<Button asChild><Link to="/account/applications">My applications</Link></Button>} /> : <ErrorState error={q.error} onRetry={() => void q.refetch()} />}</div>;
  const d = q.data!;
  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <Helmet><title>Resume your application · Fincaploan</title><meta name="robots" content="noindex,nofollow" /></Helmet>
      <Card className="p-6 sm:p-8">
        <h1 className="text-2xl font-extrabold">Welcome back</h1>
        <p className="mt-2 text-sm text-muted">Your application for <strong>{d.product.name}</strong> is saved. Your earlier answers are kept, so you will not be asked for them again.</p>
        <dl className="mt-5 grid gap-3 text-sm">
          <div><dt className="text-xs text-muted">Stage</dt><dd className="font-semibold">{STAGE[d.stage] ?? d.stage}</dd></div>
          <div><dt className="text-xs text-muted">Reference</dt><dd className="font-mono font-semibold">{d.leadReference ?? '—'}</dd></div>
          <div><dt className="text-xs text-muted">Kept until</dt><dd className="font-semibold">{formatDate(d.expiresAt)}</dd></div>
        </dl>
        <p className="mt-4 text-sm text-muted">The lender will contact you about the next steps. We will show the remaining steps here as they become available.</p>
        <Button asChild className="mt-5"><Link to="/account/applications">View my applications</Link></Button>
      </Card>
    </div>
  );
}
