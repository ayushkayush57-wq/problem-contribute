import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { ApiError } from '@/lib/api/client';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate } from '@/lib/formatting';
import { cq, getReport } from './api';
import { BAND_META } from './logic';
import { AccountsSummary, FactorList, PaymentGrid, SimulatedBadge } from './parts';

/** Print-friendly full report. "Print / save as PDF" uses the browser; the account chrome is hidden when printing. */
export default function ReportPrint() {
  const q = useQuery({ queryKey: cq.report, queryFn: getReport, retry: false });
  if (q.isLoading) return <div role="status" aria-label="Loading"><Skeleton className="h-96 rounded-xl" /></div>;
  if (q.isError)
    return q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 403)
      ? <div className="space-y-3"><p className="text-sm">There is no credit report to show yet.</p><Button asChild variant="outline"><Link to="/account/credit">Go to credit score</Link></Button></div>
      : <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const r = q.data!;
  return (
    <article aria-labelledby="rp-h" className="report-print space-y-5 rounded-xl border border-line bg-surface p-5">
      <Helmet><title>Credit report · My Fincaploan</title><meta name="robots" content="noindex,nofollow" /></Helmet>
      <style>{`@media print { header, nav[aria-label="Account"], .no-print { display: none !important; } body, .report-print { background: #fff !important; } .report-print { border: 0 !important; padding: 0 !important; } .report-print section { break-inside: avoid; } }`}</style>
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm"><Link to="/account/credit"><ArrowLeft className="size-4" aria-hidden />Back</Link></Button>
        <Button size="sm" onClick={() => window.print()}><Printer className="size-4" aria-hidden />Print or save as PDF</Button>
      </div>
      <header>
        <h1 id="rp-h" className="text-2xl font-extrabold">Credit report summary</h1>
        <p className="text-sm text-muted">{r.bureau} soft enquiry, fetched {formatDate(r.fetchedAt, true)}. For {r.identity.name}, PAN {r.identity.panMasked}.</p>
        {r.simulated && <div className="mt-2 flex flex-wrap items-center gap-2"><SimulatedBadge /><span className="text-xs text-warning">This is simulated development data, not a real credit report.</span></div>}
      </header>
      <section aria-labelledby="rp-score"><h2 id="rp-score" className="text-lg font-bold">Score</h2><p className="text-4xl font-extrabold text-navy">{r.score} <span className="text-base font-semibold">of 900 · {BAND_META[r.band].label}</span></p></section>
      <section aria-labelledby="rp-factors"><h2 id="rp-factors" className="mb-2 text-lg font-bold">What affects your score</h2><FactorList factors={r.factors} /></section>
      <section aria-labelledby="rp-acc"><h2 id="rp-acc" className="mb-2 text-lg font-bold">Accounts</h2><AccountsSummary report={r.report} /></section>
      <section aria-labelledby="rp-pay"><h2 id="rp-pay" className="mb-2 text-lg font-bold">Payment history</h2><PaymentGrid months={r.report.paymentHistory.months} /></section>
      <section aria-labelledby="rp-enq">
        <h2 id="rp-enq" className="mb-2 text-lg font-bold">Enquiries</h2>
        {r.report.enquiries.length ? <ul className="list-disc space-y-1 pl-5 text-sm">{r.report.enquiries.map((e) => <li key={e.id}>{formatDate(e.date)}: {e.purpose.replace(/_/g, ' ').toLowerCase()} ({e.lender})</li>)}</ul> : <p className="text-sm text-muted">No enquiries.</p>}
      </section>
      <p className="text-xs text-muted">Factor weights and tips are explanations, not your bureau’s algorithm. Account numbers are masked. This summary is provided for your information.</p>
    </article>
  );
}
