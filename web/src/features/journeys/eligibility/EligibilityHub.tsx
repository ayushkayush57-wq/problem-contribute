import { Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { ArrowLeftRight, ArrowRight, Bike, Briefcase, Building2, Car, Coins, CreditCard, GraduationCap, Home, ShieldCheck, Wallet, type LucideIcon } from 'lucide-react';
import { Card } from '@/components/ui/primitives';
import { CATEGORIES } from './config';

const ICONS: Record<string, LucideIcon> = {
  personal: Wallet, home: Home, lap: Building2, business: Briefcase, education: GraduationCap, car: Car,
  'two-wheeler': Bike, gold: Coins, 'balance-transfer': ArrowLeftRight, 'credit-card': CreditCard,
};

export default function EligibilityHub() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:py-14">
      <Helmet>
        <title>Check loan eligibility · Fincaploan</title>
        <meta name="description" content="See which lenders you may qualify with, with indicative amount, EMI and rate, in about two minutes. No credit score impact." />
      </Helmet>
      <h1 className="font-display text-4xl font-extrabold sm:text-5xl">Check your loan eligibility</h1>
      <p className="mt-3 max-w-2xl text-muted">Answer a few questions and see which lenders&rsquo; rules you meet, with an indicative amount, EMI and rate for each and the reason behind every result. Takes about two minutes.</p>
      <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
        <li className="flex items-center gap-1.5"><ShieldCheck className="size-4 text-accent-deep" aria-hidden />Not a credit check: no impact on your score</li>
        <li>No PAN or Aadhaar needed</li>
        <li>Nothing shared with a lender until you choose</li>
      </ul>
      <h2 className="mt-10 text-xl font-bold">What do you need?</h2>
      <ul className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {CATEGORIES.map((c) => {
          const Icon = ICONS[c.slug] ?? Wallet;
          return (
            <li key={c.slug}>
              <Link to={`/check-eligibility/${c.slug}`} className="hover-lift block h-full">
                <Card className="flex h-full flex-col gap-2 p-6 transition hover:border-brand/40 hover:shadow-pop">
                  <span className="mb-1 grid size-12 place-items-center rounded-2xl bg-surface-green text-accent-deep"><Icon className="size-6" aria-hidden /></span>
                  <span className="text-lg font-bold text-navy">{c.title}</span>
                  <span className="text-sm text-muted">{c.blurb}</span>
                  <span className="mt-auto inline-flex items-center gap-1 pt-2 text-sm font-semibold text-brand">Check eligibility<ArrowRight className="size-4" aria-hidden /></span>
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="mt-8 text-xs text-muted">Results are indicative, based on lenders&rsquo; published terms and the information you provide. They are not an offer or approval; each lender decides after its own assessment.</p>
    </div>
  );
}
