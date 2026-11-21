import { useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/AuthProvider';
import { getClickId } from '@/features/public/attribution';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { formatDate, formatPaise } from '@/lib/formatting';
import { claim, eligKeys, fetchConsent, startApplication, type ConsentCurrent } from './api';
import { useResult } from './ResultsPage';
import { amountText, rateText } from './present';
import type { ConsentChoice, StartResult } from './types';

function ConsentBox({ c, checked, onChange, error }: { c: ConsentCurrent; checked: boolean; onChange: (v: boolean) => void; error?: string }) {
  const id = `consent-${c.purpose}`;
  return (
    <div className="rounded-xl border border-line p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">Consent text, version {c.version}</p>
      <p className="mt-2 text-sm">{c.text}</p>
      <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm">
        <input id={id} type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--color-brand)]" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined} />
        <span>I agree to the above.</span>
      </label>
      {error && <p id={`${id}-err`} className="mt-2 text-xs text-danger">{error}</p>}
    </div>
  );
}

export default function ContinuePage() {
  const { id = '', slug = '' } = useParams();
  const [sp] = useSearchParams();
  const token = sp.get('t');
  const loc = useLocation();
  const qc = useQueryClient();
  const { status, principal } = useAuth();
  const isCustomer = status === 'authenticated' && principal?.type === 'CUSTOMER';
  const result = useResult(id, token);
  const [tick, setTick] = useState<Record<string, boolean>>({});
  const [formErr, setFormErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  const [done, setDone] = useState<StartResult | null>(null);

  const needsProcessing = result.data ? !result.data.saved : true;
  const purposes = ['LEAD_SUBMISSION', 'PARTNER_SHARING', ...(needsProcessing ? ['ELIGIBILITY_PROCESSING'] : [])];
  const consents = useQueries({ queries: purposes.map((p) => ({ queryKey: eligKeys.consent(p), queryFn: () => fetchConsent(p), staleTime: 0, enabled: isCustomer })) });

  const offer = result.data ? [...result.data.sponsored, ...result.data.offers].find((o) => o.productSlug === slug) : undefined;

  const go = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      const cur = Object.fromEntries(purposes.map((p, i) => [p, consents[i]!.data])) as Record<string, ConsentCurrent | null | undefined>;
      const missing: Record<string, string> = {};
      for (const p of purposes) { if (!cur[p]) missing[p] = 'Consent text is unavailable. Please try again later.'; else if (!tick[p]) missing[p] = 'Tick the box to agree, or go back.'; }
      if (Object.keys(missing).length) throw Object.assign(new Error('consent'), { fields: missing });
      const choice = (p: string): ConsentChoice => ({ purpose: p, version: cur[p]!.version, granted: true });
      if (needsProcessing) {
        if (!token) throw new Error('no-token');
        await claim(id, token, [choice('ELIGIBILITY_PROCESSING')]);
      }
      return startApplication({ eligibilityId: id, productSlug: slug, consents: [choice('LEAD_SUBMISSION'), choice('PARTNER_SHARING')], clickId: getClickId(), landingPage: '/check-eligibility/results' });
    },
    onSuccess: (r) => { setDone(r); void qc.invalidateQueries({ queryKey: ['elig'] }); },
    onError: (e) => {
      const fields = (e as { fields?: Record<string, string> }).fields;
      if (fields) { setFieldErr(fields); setFormErr('Please agree to the consents below to continue.'); return; }
      setFieldErr({});
      if (!(e instanceof ApiError)) { setFormErr('We could not complete this. Check your connection and try again; nothing has been shared.'); return; }
      if (e.status === 409) { setTick({}); void qc.invalidateQueries({ queryKey: ['elig', 'consent'] }); setFormErr('A consent text has just been updated. Please read it again and agree to continue.'); return; }
      if (e.status === 422) { setFormErr('This product is not available for your profile.'); return; }
      if (e.status === 404) { setFormErr('This result has expired or is not yours. Please run the check again.'); return; }
      if (e.status === 429) { setFormErr('Too many attempts. Please wait a minute and try again.'); return; }
      setFormErr(e.message);
    },
  });

  const from = loc.pathname + loc.search;
  if (!isCustomer && status !== 'loading') {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <Helmet><title>Continue · Fincaploan</title><meta name="robots" content="noindex,nofollow" /></Helmet>
        <Card className="p-6 shadow-pop sm:p-8">
          <h1 className="font-display text-2xl font-extrabold">Sign in to continue</h1>
          <p className="mt-2 text-sm text-muted">We will text a one-time code to your mobile number so we can save your result and start your application. You will come straight back to this page.</p>
          <Button asChild className="mt-5 w-full"><Link to="/login" state={{ from }}>Sign in with mobile OTP</Link></Button>
        </Card>
      </div>
    );
  }
  if (result.isLoading || status === 'loading') return <div className="mx-auto max-w-lg space-y-4 px-4 py-12" aria-busy="true"><Skeleton className="h-8 w-1/2" /><Skeleton className="h-40" /></div>;
  if (result.isError) return <div className="mx-auto max-w-lg px-4 py-12">{result.error instanceof ApiError && result.error.status === 404 ? <EmptyState title="This result is no longer available" action={<Button asChild><Link to="/check-eligibility">Check eligibility again</Link></Button>} /> : <ErrorState error={result.error} onRetry={() => void result.refetch()} />}</div>;
  if (!offer) return <div className="mx-auto max-w-lg px-4 py-12"><EmptyState title="This offer is not available for your profile" body="Pick another offer from your results." action={<Button asChild><Link to={`/check-eligibility/results/${id}${token ? `?t=${encodeURIComponent(token)}` : ''}`}>Back to results</Link></Button>} /></div>;

  if (done) {
    const resumeUrl = done.resumeToken ? `${window.location.origin}/check-eligibility/resume?token=${encodeURIComponent(done.resumeToken)}` : null;
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <Helmet><title>Application started · Fincaploan</title><meta name="robots" content="noindex,nofollow" /></Helmet>
        <Card className="p-6 shadow-pop sm:p-8">
          <CheckCircle2 className="size-8 text-success" aria-hidden />
          <h1 className="mt-3 text-2xl font-extrabold" tabIndex={-1} ref={(el) => el?.focus()}>Your application with {offer.lender.name} has started</h1>
          <p className="mt-2 text-sm text-muted">We have shared the details you agreed to with {offer.lender.name}. This is a request, not an approval: the lender decides after its own checks and will contact you.</p>
          <dl className="mt-5 grid gap-3 text-sm">
            <div><dt className="text-xs text-muted">Reference</dt><dd className="font-mono font-semibold">{done.draft.leadReference}</dd></div>
            <div><dt className="text-xs text-muted">Product</dt><dd className="font-semibold">{done.draft.product.name}</dd></div>
            <div><dt className="text-xs text-muted">Draft kept until</dt><dd className="font-semibold">{formatDate(done.draft.expiresAt)}</dd></div>
          </dl>
          {resumeUrl && (
            <div className="mt-5 rounded-xl bg-surface-blue p-4 text-sm">
              <p className="font-semibold">Your resume link</p>
              <p className="mt-1 break-all text-xs text-muted">{resumeUrl}</p>
              <p className="mt-1 text-xs text-muted">Shown only once. You will need to sign in with your mobile number to use it, so it is useless to anyone else.</p>
            </div>
          )}
          <div className="mt-6 flex flex-wrap gap-3"><Button asChild><Link to="/account/applications">View my applications</Link></Button><Button asChild variant="outline"><Link to="/check-eligibility">Check another loan</Link></Button></div>
        </Card>
      </div>
    );
  }

  const amount = amountText(offer); const rate = rateText(offer);
  return (
    <div className="mx-auto max-w-lg px-4 py-10 sm:py-12">
      <Helmet><title>{`Continue with ${offer.lender.name} · Fincaploan`}</title><meta name="robots" content="noindex,nofollow" /></Helmet>
      <h1 className="text-2xl font-extrabold">Continue with {offer.lender.name}</h1>
      <Card className="mt-5 p-5">
        <h2 className="font-bold">{offer.productName}</h2>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs text-muted">{amount.label}</dt><dd className="font-bold">{amount.value}</dd></div>
          <div><dt className="text-xs text-muted">EMI a month</dt><dd className="font-bold">{formatPaise(offer.emiMinor)}</dd></div>
          <div><dt className="text-xs text-muted">{rate.label}</dt><dd className="font-bold">{rate.value}</dd></div>
          <div><dt className="text-xs text-muted">Tenure</dt><dd className="font-bold">{offer.tenureMonths ? `${offer.tenureMonths} months` : '—'}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-muted">Indicative figures. You will see the lender&rsquo;s key facts statement with the final APR, fees and total cost before you accept anything.</p>
      </Card>

      <form className="mt-6 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); setFormErr(null); setFieldErr({}); go.mutate(); }}>
        <div className="flex gap-3 rounded-xl bg-surface-blue p-4 text-sm"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden /><p>If you continue, we share your <strong>name, mobile number, city and requested amount</strong> with {offer.lender.name} so it can contact you. Nothing is shared before you agree below. Your PAN and Aadhaar are not shared.</p></div>
        {purposes.map((p, i) => {
          const q = consents[i]!;
          if (q.isLoading) return <Skeleton key={p} className="h-28" />;
          if (q.isError) return <ErrorState key={p} error={q.error} compact onRetry={() => void q.refetch()} />;
          if (!q.data) return <p key={p} role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-warning">A required consent text is unavailable, so we cannot continue right now.</p>;
          return <ConsentBox key={p} c={q.data} checked={!!tick[p]} onChange={(v) => { setTick((t) => ({ ...t, [p]: v })); setFieldErr((f) => { const { [p]: _d, ...r } = f; return r; }); }} error={fieldErr[p]} />;
        })}
        {formErr && <p role="alert" className="rounded-xl border border-danger bg-red-50 p-3 text-sm text-danger">{formErr}</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button asChild variant="ghost"><Link to={`/check-eligibility/results/${id}${token ? `?t=${encodeURIComponent(token)}` : ''}`}>No, thanks: back to results</Link></Button>
          <Button type="submit" loading={go.isPending}>Share and continue</Button>
        </div>
      </form>
    </div>
  );
}
