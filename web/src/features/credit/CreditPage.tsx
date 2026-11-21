import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError } from '@/lib/api/client';
import { ConfirmDialog } from '@/components/admin/kit';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { Page } from '@/features/account/pages/common';
import { formatDate } from '@/lib/formatting';
import { cq, getConsentState, getReport, pullReport, setCreditConsent, withdrawCreditConsent } from './api';
import { BAND_META } from './logic';
import { AccountsSummary, Alerts, BandTable, FactorList, HistoryChart, ImprovementPlan, PaymentGrid, PullFormCard, ScoreGauge, SimulatedBadge, Simulator } from './parts';
import type { ConsentState } from './types';

function Section({ title, children, id }: { title: string; children: React.ReactNode; id: string }) {
  return (
    <Card className="p-5 sm:p-6" aria-labelledby={id} role="region">
      <h2 id={id} className="mb-4 font-display text-xl font-bold text-navy dark:text-white">{title}</h2>
      {children}
    </Card>
  );
}

function ConsentCard({ state }: { state: ConsentState }) {
  const qc = useQueryClient();
  const [agree, setAgree] = useState(false);
  const set = useMutation({
    mutationFn: (granted: boolean) => setCreditConsent({ granted, version: state.text.version }),
    onSuccess: (_d, granted) => { toast[granted ? 'success' : 'message'](granted ? 'Consent recorded' : 'No problem. We have not fetched anything.'); void qc.invalidateQueries({ queryKey: cq.consent }); },
  });
  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center gap-2"><ShieldCheck className="size-6 text-brand" aria-hidden /><h2 className="text-lg font-bold text-navy">Check your credit score for free</h2>{state.simulated && <SimulatedBadge />}</div>
      <p className="text-sm">This is a <strong>soft enquiry</strong>: it does not affect your score and lenders do not see it as an application. We only fetch your report after you agree below, and you can withdraw at any time.</p>
      {state.declined && <p className="rounded-lg bg-surface-blue p-3 text-sm" role="status">You declined earlier. Nothing was fetched. You can change your mind below.</p>}
      <section aria-labelledby="consent-text-h" className="rounded-lg border border-line bg-surface-blue/60 p-3">
        <h3 id="consent-text-h" className="text-sm font-bold">Consent (version {state.text.version})</h3>
        <p className="mt-1 whitespace-pre-line text-sm">{state.text.text}</p>
      </section>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-4" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I have read the above and I agree to a soft credit enquiry on my credit information.</label>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => set.mutate(true)} disabled={!agree} loading={set.isPending && set.variables === true}>Agree and continue</Button>
        <Button variant="outline" onClick={() => set.mutate(false)} loading={set.isPending && set.variables === false}>No thanks</Button>
      </div>
    </Card>
  );
}

function Dashboard({ consent }: { consent: ConsentState }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [refresh, setRefresh] = useState(false);
  const [now] = useState(() => Date.now());
  const rep = useQuery({ queryKey: cq.report, queryFn: getReport, retry: false });
  const pull = useMutation({
    meta: { silent: true },
    mutationFn: pullReport,
    onSuccess: () => { toast.success('Report updated'); setRefresh(false); void qc.invalidateQueries({ queryKey: ['credit'] }); },
    onError: (e) => toast.error(e instanceof ApiError && e.status === 409 ? 'You can refresh your report once every 30 days.' : e instanceof Error ? e.message : 'Could not fetch your report'),
  });
  const withdraw = useMutation({
    mutationFn: withdrawCreditConsent,
    onSuccess: (r) => { toast.success(r.dataDeleted ? 'Consent withdrawn and your credit data deleted' : 'Consent withdrawn'); setConfirm(false); for (const k of [cq.report, cq.history, cq.plan, cq.alerts]) qc.removeQueries({ queryKey: k }); void qc.invalidateQueries({ queryKey: cq.consent }); },
  });

  if (rep.isLoading) return <div className="space-y-4" role="status" aria-label="Loading"><Skeleton className="h-56 rounded-xl" /><Skeleton className="h-40 rounded-xl" /></div>;
  const noReport = rep.error instanceof ApiError && rep.error.status === 404;
  if (rep.isError && !noReport) return <ErrorState error={rep.error} onRetry={() => rep.refetch()} />;

  if (noReport || !rep.data)
    return (
      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-bold text-navy">Get your report</h2>{consent.simulated && <SimulatedBadge />}</div>
        <p className="text-sm text-muted">Enter the details your credit report is held under. We use them for a soft enquiry only.</p>
        <PullFormCard pending={pull.isPending} onSubmit={(v) => pull.mutate(v)} />
        <WithdrawRow onClick={() => setConfirm(true)} />
        <WithdrawDialog open={confirm} onOpenChange={setConfirm} onConfirm={() => withdraw.mutate()} loading={withdraw.isPending} />
      </Card>
    );

  const r = rep.data;
  const canRefresh = new Date(r.nextEligiblePullAt).getTime() <= now;
  return (
    <div className="space-y-4">
      <Card className="relative overflow-hidden bg-gradient-to-br from-surface-blue via-surface to-surface-green p-6 shadow-pop sm:p-8">
        <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-[18rem_1fr] [&>*]:min-w-0">
          <ScoreGauge score={r.score} band={r.band} />
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {r.simulated && <SimulatedBadge />}
              <span className="rounded-full bg-surface-blue px-2.5 py-0.5 text-xs font-semibold text-navy">{r.bureau} · soft enquiry</span>
            </div>
            <p className="text-sm">{BAND_META[r.band].message}</p>
            <p className="text-xs text-muted">Report for {r.identity.name}, PAN {r.identity.panMasked}. Fetched {formatDate(r.fetchedAt, true)}. {canRefresh ? 'You can refresh it now.' : `Next refresh available ${formatDate(r.nextEligiblePullAt)}.`}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button asChild variant="outline" size="sm"><Link to="/account/credit/report"><Printer className="size-4" aria-hidden />View printable report</Link></Button>
              <Button variant="outline" size="sm" disabled={!canRefresh} onClick={() => setRefresh((v) => !v)} aria-expanded={refresh}>Refresh report</Button>
            </div>
            {refresh && <div className="rounded-lg border border-line p-3"><PullFormCard pending={pull.isPending} onSubmit={(v) => pull.mutate(v)} /></div>}
          </div>
        </div>
      </Card>

      <Section id="h-alerts" title="Alerts"><Alerts /></Section>
      <Section id="h-bands" title="Score bands"><BandTable current={r.band} /></Section>
      <Section id="h-factors" title="What affects your score">
        <p className="mb-3 text-xs text-muted">Weights are approximate, commonly cited ranges for explanation. Each bureau uses its own proprietary model.</p>
        <FactorList factors={r.factors} />
      </Section>
      <Section id="h-accounts" title="Accounts and enquiries"><AccountsSummary report={r.report} /></Section>
      <Section id="h-pay" title="Payment history"><PaymentGrid months={r.report.paymentHistory.months} /></Section>
      <Section id="h-hist" title="Score history"><HistoryChart /></Section>
      <Section id="h-sim" title="What if? Score simulator"><Simulator report={r} /></Section>
      <Section id="h-plan" title="Your improvement plan"><p className="mb-3 text-xs text-muted">Impacts are estimates from the same rule model as the simulator.</p><ImprovementPlan /></Section>
      <Section id="h-dispute" title="Something look wrong?"><p className="text-sm">You can dispute errors with the bureau and the lender. <Link to="/credit-score#dispute" className="font-semibold text-brand hover:underline">Read the dispute guide</Link>.</p></Section>
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <p className="max-w-xl text-sm text-muted">Consent given {consent.grantedAt ? formatDate(consent.grantedAt) : ''}. Withdrawing stops monthly monitoring and deletes your stored credit report and history.</p>
        <WithdrawRow onClick={() => setConfirm(true)} />
      </Card>
      <WithdrawDialog open={confirm} onOpenChange={setConfirm} onConfirm={() => withdraw.mutate()} loading={withdraw.isPending} />
    </div>
  );
}

function WithdrawRow({ onClick }: { onClick: () => void }) {
  return <Button variant="danger" size="sm" onClick={onClick}>Withdraw consent</Button>;
}
function WithdrawDialog({ open, onOpenChange, onConfirm, loading }: { open: boolean; onOpenChange: (o: boolean) => void; onConfirm: () => void; loading: boolean }) {
  return <ConfirmDialog open={open} onOpenChange={onOpenChange} title="Withdraw credit consent?" danger confirmLabel="Withdraw and delete" loading={loading} onConfirm={onConfirm} body="We will stop monitoring and delete your stored credit report, score history and alerts. You can give consent again later." />;
}

export default function CreditPage() {
  const q = useQuery({ queryKey: cq.consent, queryFn: getConsentState });
  return (
    <Page title="Credit score" description="Free, soft-enquiry credit report with an explainer, what-if simulator and monthly monitoring.">
      {q.isLoading ? <div role="status" aria-label="Loading"><Skeleton className="h-56 rounded-xl" /></div>
        : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} />
        : !q.data!.active ? <ConsentCard state={q.data!} />
        : <Dashboard consent={q.data!} />}
    </Page>
  );
}
