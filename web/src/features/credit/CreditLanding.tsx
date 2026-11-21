import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck, Lock, TrendingUp } from 'lucide-react';
import { useAuth } from '@/lib/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/primitives';
import { ErrorState } from '@/components/feedback/feedback';
import { Seo } from '@/features/public/components/Seo';
import { Breadcrumbs, Container } from '@/features/public/components/ui';
import { cq, getGuide } from './api';
import { BAND_META } from './logic';

export default function CreditLanding() {
  const { principal } = useAuth();
  const guide = useQuery({ queryKey: cq.guide, queryFn: getGuide, staleTime: 3_600_000 });
  const isCustomer = principal?.type === 'CUSTOMER';
  const cta = isCustomer
    ? <Button asChild size="lg" className="glow-btn rounded-full"><Link to="/account/credit">Check my credit score</Link></Button>
    : <Button asChild size="lg" className="glow-btn rounded-full"><Link to="/login" state={{ from: '/account/credit' }}>Verify my mobile and check my score</Link></Button>;
  return (
    <Container className="max-w-4xl py-12 sm:py-16">
      <Seo title="Check your credit score for free" description="See your credit score and report with a soft enquiry that does not affect your score, understand what drives it, and get a plan to improve it." canonical="/credit-score" />
      <Breadcrumbs items={[{ name: 'Home', to: '/' }, { name: 'Credit score' }]} />
      <h1 className="font-display text-4xl font-extrabold sm:text-5xl">Check your credit score for <span className="text-grad">free</span></h1>
      <p className="mt-2 max-w-2xl text-muted">See your score, understand what drives it, try “what if” scenarios and get a step-by-step plan. Checking your own score is a <strong>soft enquiry</strong>, so it never lowers your score.</p>
      <div className="mt-5">{cta}</div>

      <section aria-labelledby="how" className="mt-10">
        <h2 id="how" className="text-xl font-bold">How it works</h2>
        <ol className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            [ShieldCheck, '1. Verify your mobile', 'Sign in with a one-time code sent to your phone.'],
            [Lock, '2. Give consent', 'Read the consent text and agree, or decline. Nothing is fetched until you agree. Withdraw any time.'],
            [TrendingUp, '3. See your report', 'Enter your PAN and date of birth. We show your score, report, simulator and improvement plan.'],
          ].map(([Icon, t, b]) => { const I = Icon as typeof ShieldCheck; return <li key={t as string}><Card className="h-full p-5 transition hover:-translate-y-1 hover:shadow-pop"><span className="grid size-11 place-items-center rounded-xl bg-grad-brand text-white"><I className="size-5" aria-hidden /></span><h3 className="mt-3 font-display text-lg font-bold">{t as string}</h3><p className="text-sm text-muted">{b as string}</p></Card></li>; })}
        </ol>
      </section>

      <section aria-labelledby="soft" className="mt-10">
        <h2 id="soft" className="text-xl font-bold">Soft pull, explained</h2>
        <p className="mt-2 text-sm">{guide.data?.softPull ?? 'A soft pull shows you your own report and does not lower your score or appear to lenders as a credit application.'}</p>
        <p className="mt-2 text-sm text-muted">Your PAN is stored encrypted and shown masked. When you withdraw consent, your stored report and history are deleted.</p>
      </section>

      <section aria-labelledby="weights" className="mt-10">
        <h2 id="weights" className="text-xl font-bold">What affects a credit score</h2>
        {guide.isLoading ? <Skeleton className="mt-3 h-40" /> : guide.isError ? <ErrorState compact error={guide.error} onRetry={() => guide.refetch()} /> : (
          <>
            <ul className="mt-3 space-y-2">{guide.data!.weights.map((w) => <li key={w.key} className="rounded-2xl border border-line bg-surface-alt p-4"><p className="font-semibold">{w.label} <span className="font-normal text-muted">(about {w.weightPct}%)</span></p><p className="text-sm text-muted">{w.description}</p></li>)}</ul>
            <p className="mt-2 text-xs text-muted">{guide.data!.weightsNote}</p>
            <h3 className="mt-6 text-lg font-bold">Score bands</h3>
            <div className="mt-2 overflow-x-auto" tabIndex={0} role="region" aria-label="Score bands table"><table className="w-full text-left text-sm"><caption className="sr-only">Score bands</caption><thead><tr className="border-b border-line text-xs text-muted"><th scope="col" className="py-2 pr-3">Band</th><th scope="col" className="py-2">Range</th></tr></thead><tbody>{guide.data!.bands.map((b) => <tr key={b.band} className="border-b border-line/60"><th scope="row" className="py-2 pr-3 font-semibold">{BAND_META[b.band].label}</th><td className="py-2">{b.min} to {b.max}</td></tr>)}</tbody></table></div>
          </>
        )}
      </section>

      <section id="dispute" aria-labelledby="dispute-h" className="mt-10 scroll-mt-20">
        <h2 id="dispute-h" className="text-xl font-bold">Found an error? How to dispute it</h2>
        {guide.data && (
          <>
            <p className="mt-2 text-sm">{guide.data.dispute.intro}</p>
            <ol className="mt-3 space-y-2">{guide.data.dispute.steps.map((s, i) => <li key={s.title} className="rounded-lg border border-line p-3"><p className="font-semibold">{i + 1}. {s.title}</p><p className="text-sm text-muted">{s.body}</p></li>)}</ol>
            <p className="mt-2 text-xs text-muted">{guide.data.dispute.note}</p>
          </>
        )}
      </section>
      <div className="mt-10">{cta}</div>
    </Container>
  );
}
