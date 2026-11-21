import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useQuery } from '@tanstack/react-query';
import { Info, Pencil } from 'lucide-react';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { fetchMine, fetchResult, eligKeys } from './api';
import { slugForCategoryKey } from './config';
import { OfferCard } from './OfferCard';
import { COMPARE_ROWS, failedReasons, MAX_COMPARE, toggleCompare } from './present';
import type { EligibilityResult, Offer } from './types';

export function useResult(id: string, token: string | null) {
  const { principal, status } = useAuth();
  const isCustomer = status === 'authenticated' && principal?.type === 'CUSTOMER';
  return useQuery({
    queryKey: token ? eligKeys.result(id, token) : eligKeys.mine(id),
    queryFn: () => (token ? fetchResult(id, token) : fetchMine(id)),
    enabled: !!token || isCustomer,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
  });
}

function CompareTable({ offers }: { offers: Offer[] }) {
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full min-w-[34rem] text-left text-sm">
        <caption className="p-4 text-left text-base font-bold">Comparing {offers.length} offers</caption>
        <thead><tr><th scope="col" className="px-4 py-2 text-xs text-muted">Feature</th>{offers.map((o) => <th key={o.offerId} scope="col" className="px-4 py-2">{o.productName}</th>)}</tr></thead>
        <tbody>
          {COMPARE_ROWS.map((r) => (
            <tr key={r.label} className="border-t border-line"><th scope="row" className="px-4 py-2 text-xs font-medium text-muted">{r.label}</th>{offers.map((o) => <td key={o.offerId} className="px-4 py-2 font-medium">{r.get(o)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Results({ r, token }: { r: EligibilityResult; token: string | null }) {
  const [picked, setPicked] = useState<string[]>([]);
  const all = [...r.sponsored, ...r.offers];
  const compared = picked.map((id) => all.find((o) => o.offerId === id)).filter((o): o is Offer => !!o);
  const slug = slugForCategoryKey(r.category);
  const matches = all.length;
  const w = r.meta.ranking.weights;
  const card = (o: Offer) => <li key={o.offerId}><OfferCard offer={o} resultId={r.id} token={token} compared={picked.includes(o.offerId)} canCompare={picked.length < MAX_COMPARE} onToggleCompare={() => setPicked((p) => toggleCompare(p, o.offerId))} /></li>;

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-12">
      <Helmet><title>Your loan eligibility results · Fincaploan</title><meta name="robots" content="noindex,nofollow" /><meta name="referrer" content="no-referrer" /></Helmet>
      <h1 className="font-display text-3xl font-extrabold sm:text-4xl">{matches > 0 ? `${matches} ${matches === 1 ? 'lender' : 'lenders'} you may qualify with` : 'No matching lenders right now'}</h1>
      <p className="mt-1 text-sm text-muted">Based on the answers you gave, checked {new Date(r.evaluatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}. This is not a credit check and does not affect your score.</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {slug && <Button asChild variant="outline" size="sm"><Link to={`/check-eligibility/${slug}`}><Pencil className="size-4" aria-hidden />Edit my answers</Link></Button>}
        {r.saved ? <span className="text-sm text-muted" role="status">Saved to your account until {new Date(r.expiresAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}.</span> : <span className="text-sm text-muted">Not saved yet. This result expires on {new Date(r.expiresAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}. Choose “Continue” on an offer to save it to your account.</span>}
      </div>
      <p role="note" className="mt-4 flex gap-2 rounded-xl bg-surface-blue p-3 text-sm"><Info className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden /><span>{r.meta.disclaimer}</span></p>

      {r.sponsored.length > 0 && (
        <section aria-labelledby="sponsored-h" className="mt-8">
          <h2 id="sponsored-h" className="text-lg font-bold">Sponsored</h2>
          <p className="mb-3 text-sm text-muted">Paid placement. Sponsored lenders appear here only if you also meet their rules, and sponsorship never changes the eligibility result or the ranking below.</p>
          <ul className="space-y-4">{r.sponsored.map(card)}</ul>
        </section>
      )}

      <section aria-labelledby="ranked-h" className="mt-8">
        <h2 id="ranked-h" className="font-display text-xl font-bold">Best matches for you</h2>
        {r.offers.length === 0 ? (
          <div className="mt-3"><EmptyState title={r.sponsored.length ? 'No other matches' : 'No lender matches your answers yet'} body={r.ineligible.length ? 'See below why the available lenders did not match. Changing your amount, tenure or income details may help.' : 'We do not have lenders listed for this loan type yet. Please check back soon.'} /></div>
        ) : (
          <ol className="mt-3 space-y-4">{r.offers.map(card)}</ol>
        )}
        <details className="mt-4 rounded-xl border border-line px-4 py-3 text-sm">
          <summary className="cursor-pointer font-semibold">How offers are ranked</summary>
          <p className="mt-2 text-muted">{r.meta.ranking.formula}</p>
          <p className="mt-2 text-muted">Current weights: fit {w.fit}, rate {w.rate}, total cost {w.cost}, speed {w.speed}, features {w.features}. Fit is how fully you meet the lender&rsquo;s rules; rate and cost compare the options shown; speed and features come from the lender listing.</p>
        </details>
      </section>

      {compared.length >= 2 && <section aria-labelledby="cmp-h" className="mt-8"><h2 id="cmp-h" className="sr-only">Comparison</h2><CompareTable offers={compared} /></section>}
      {picked.length === 1 && <p className="mt-4 text-sm text-muted" role="status">Pick one more offer to compare (up to {MAX_COMPARE}).</p>}

      {r.ineligible.length > 0 && (
        <section aria-labelledby="inel-h" className="mt-8">
          <details className="rounded-xl border border-line px-4 py-3">
            <summary id="inel-h" className="cursor-pointer text-base font-bold">Not available for your profile ({r.ineligible.length})</summary>
            <ul className="mt-3 space-y-4">
              {r.ineligible.map((o) => (
                <li key={o.offerId}>
                  <p className="font-semibold">{o.productName} <span className="font-normal text-muted">· {o.lender.name}</span></p>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted">{(failedReasons(o).length ? failedReasons(o) : o.reasons.filter((x) => !x.passed)).map((x) => <li key={x.code + x.message}>{x.message}</li>)}</ul>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}
    </div>
  );
}

export default function ResultsPage() {
  const { id = '' } = useParams();
  const [sp] = useSearchParams();
  const token = sp.get('t');
  const { status, principal } = useAuth();
  const q = useResult(id, token);

  if (!token && status !== 'authenticated') {
    return <div className="mx-auto max-w-xl px-4 py-16"><EmptyState title="This link is incomplete" body="Open the full link you were given, or start a new check." action={<Button asChild><Link to="/check-eligibility">Check eligibility</Link></Button>} /></div>;
  }
  if (!token && principal?.type !== 'CUSTOMER') {
    return <div className="mx-auto max-w-xl px-4 py-16"><EmptyState title="Sign in to see this result" action={<Button asChild><Link to="/login" state={{ from: `/check-eligibility/results/${id}` }}>Sign in</Link></Button>} /></div>;
  }
  if (q.isLoading) return <div className="mx-auto max-w-4xl space-y-4 px-4 py-12" aria-busy="true"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-48" /><Skeleton className="h-48" /></div>;
  if (q.isError) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return <div className="mx-auto max-w-xl px-4 py-16">{notFound ? <EmptyState title="This result is no longer available" body="Results expire after a short time unless you save them. Please run the check again." action={<Button asChild><Link to="/check-eligibility">Check eligibility again</Link></Button>} /> : <ErrorState error={q.error} onRetry={() => void q.refetch()} />}</div>;
  }
  return <Results r={q.data!} token={token} />;
}
