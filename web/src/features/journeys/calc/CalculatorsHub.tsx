import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ArrowRight, Calculator, Info } from 'lucide-react';
import { Card } from '@/components/ui/primitives';
import { CALCULATORS } from './defs';
import { useCalcMeta } from './api';

export default function CalculatorsHub() {
  const { data } = useCalcMeta();
  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <Helmet><title>Loan and cover calculators · Fincaploan</title><meta name="description" content="EMI, affordability, balance transfer, repayment schedule and term cover calculators. Illustrative only." /></Helmet>
      <h1 className="text-3xl font-extrabold">Calculators</h1>
      <p className="mt-2 max-w-2xl text-muted">Plan before you apply. Results are illustrative arithmetic computed by our server; they are not an offer, quote or approval.</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {CALCULATORS.map((c) => (
          <Link key={c.slug} to={`/calculators/${c.slug}`} className="group rounded-[var(--radius-card)] focus-visible:outline-2">
            <Card className="h-full p-5 transition-shadow group-hover:shadow-pop">
              <Calculator className="size-6 text-brand" aria-hidden />
              <h2 className="mt-3 text-lg font-bold">{c.title}</h2>
              <p className="mt-1 text-sm text-muted">{c.blurb}</p>
              <span className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brand">Open <ArrowRight className="size-4" aria-hidden /></span>
            </Card>
          </Link>))}
      </div>
      <Card className="mt-8 flex gap-3 p-5">
        <Info className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
        <div className="text-sm text-ink">
          <h2 className="font-bold text-navy">Why is there no insurance premium calculator?</h2>
          <p className="mt-1">An insurance premium depends on the insurer’s underwriting of your age, health and cover. It cannot be responsibly estimated by a generic formula, so we do not offer one. Premiums must come from an insurer-issued quote. The term cover estimate above only suggests how much cover to think about.</p>
        </div>
      </Card>
      {data && <p className="mt-6 text-xs text-muted">{data.disclaimer} {data.rounding}</p>}
    </div>
  );
}
