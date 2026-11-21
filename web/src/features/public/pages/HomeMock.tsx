import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BadgeCheck,
  Calculator,
  Car,
  HeartPulse,
  Home,
  Lock,
  Package,
  ShieldCheck,
  Star,
  Wallet,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { getLenders, dk } from '@/features/discovery/api';
import { formatBps } from '@/lib/formatting';
import { listProducts, pk } from '../api';
import { categoriesOf, categoryPath, useCategories, type CategoryInfo } from '../categories';
import './home-mock.css';

/** Standard EMI formula, for the illustrative preview card only. */
const emi = (p: number, annualPct: number, months: number) => {
  const r = annualPct / 1200;
  return (p * r * (1 + r) ** months) / ((1 + r) ** months - 1);
};

/**
 * Hero visual: a loan-calculator preview and an insurance cover card, with product chips. The figures in the preview are a
 * worked example (stated as such on the card); the counts come from live data.
 */
function HeroVisual() {
  const { categories } = useCategories();
  const loans = categoriesOf(categories, 'LOAN').reduce((n, c) => n + c.productCount, 0);
  const cover = categoriesOf(categories, 'INSURANCE').reduce((n, c) => n + c.productCount, 0);
  const P = 500000;
  const R = 10.5;
  const N = 36;
  const e = Math.round(emi(P, R, N));
  const total = e * N;
  const interest = total - P;
  const share = interest / total;
  const C = 2 * Math.PI * 54;
  const fmt = (n: number) => `₹${n.toLocaleString('en-IN')}`;
  return (
    <div
      className="hm-vis relative mx-auto aspect-[0.8/1] w-full max-w-[560px] sm:aspect-[1.02/1]"
      aria-hidden="true"
    >
      <span className="hm-ring hm-ring-a" />
      <span className="hm-ring hm-ring-b" />
      <span className="hm-ring hm-ring-c" />
      {/* main card: EMI preview */}
      <div className="hm-glass hm-float absolute left-[8%] top-[10%] w-[88%] rounded-[28px] p-4 sm:w-[66%] sm:p-6">
        <div className="flex items-center justify-between text-xs font-semibold text-white/75">
          <span className="inline-flex items-center gap-1.5">
            <Calculator className="size-4 text-[#7fa2ff]" /> EMI preview
          </span>
          <span className="rounded-full bg-white/10 px-2.5 py-1">Example</span>
        </div>
        <div className="mt-4 flex items-center gap-5">
          <svg viewBox="0 0 128 128" className="size-24 shrink-0 -rotate-90 sm:size-32">
            <defs>
              <linearGradient id="hvd" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#5b8bff" />
                <stop offset="1" stopColor="#7a5aff" />
              </linearGradient>
            </defs>
            <circle
              cx="64"
              cy="64"
              r="54"
              fill="none"
              stroke="rgb(255 255 255 / .12)"
              strokeWidth="14"
            />
            <circle
              cx="64"
              cy="64"
              r="54"
              fill="none"
              stroke="url(#hvd)"
              strokeWidth="14"
              strokeLinecap="round"
              strokeDasharray={`${C * (1 - share)} ${C}`}
            />
            <circle
              cx="64"
              cy="64"
              r="54"
              fill="none"
              stroke="#f5c451"
              strokeWidth="14"
              strokeLinecap="round"
              strokeDasharray={`${C * share - 6} ${C}`}
              strokeDashoffset={-(C * (1 - share) + 3)}
            />
          </svg>
          <div className="min-w-0">
            <p className="text-xs text-white/70">Monthly EMI</p>
            <p className="font-display text-2xl font-extrabold text-white sm:text-3xl">{fmt(e)}</p>
            <p className="mt-2 flex items-center gap-2 text-[11px] text-white/70">
              <span className="size-2 rounded-full bg-[#7a8cff]" /> Principal {fmt(P)}
            </p>
            <p className="flex items-center gap-2 text-[11px] text-white/70">
              <span className="size-2 rounded-full bg-[#f5c451]" /> Interest {fmt(interest)}
            </p>
          </div>
        </div>
        <p className="mt-4 border-t border-white/10 pt-3 text-[11px] text-white/60">
          {fmt(P)} at {R}% for {N} months. Illustrative, not an offer.
        </p>
      </div>
      {/* insurance card */}
      <div className="hm-glass hm-float2 absolute bottom-[4%] right-[2%] w-[72%] rounded-[24px] p-4 sm:bottom-[8%] sm:w-[52%]">
        <div className="flex items-center gap-3">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#43c98a] to-[#2aa6c9] text-white">
            <ShieldCheck className="size-6" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white">Insurance cover</p>
            <p className="text-[11px] text-white/70">Health, term, motor and more</p>
          </div>
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-[11px] font-semibold text-[#7ff0b4]">
          <BadgeCheck className="size-4" />{' '}
          {cover > 0 ? `${cover} plans listed` : 'Compare plans side by side'}
        </p>
      </div>
      {/* floating chips */}
      <span className="hm-glass hm-float3 absolute right-[6%] top-[6%] hidden sm:inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-bold text-white">
        <Home className="size-4 text-[#7fa2ff]" /> Home loan
      </span>
      <span className="hm-glass hm-float absolute bottom-[34%] left-[0%] hidden sm:inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-bold text-white">
        <Car className="size-4 text-[#f5c451]" /> Car loan
      </span>
      <span className="hm-glass hm-float2 absolute bottom-[2%] left-[14%] hidden sm:inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-bold text-white">
        <HeartPulse className="size-4 text-[#ff8fa3]" /> Health cover
      </span>
      <span className="hm-glass hm-float3 absolute right-[0%] top-[40%] hidden sm:inline-flex items-center gap-2 rounded-full px-3.5 py-2 text-xs font-bold text-white">
        <Wallet className="size-4 text-[#7ff0b4]" /> {loans > 0 ? `${loans} loans` : 'Loans'}
      </span>
    </div>
  );
}

function MockHero() {
  const { categories } = useCategories();
  const lenders = useQuery({ queryKey: dk.lenders, queryFn: getLenders, staleTime: 5 * 60_000 });
  const products = categories.reduce((n, c) => n + c.productCount, 0);
  const providers = lenders.data?.length ?? 0;
  return (
    <section className="relative isolate overflow-hidden">
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-6 px-4 pb-10 pt-8 sm:px-6 lg:grid-cols-[1fr_1.05fr] lg:px-8 lg:pb-16 lg:pt-12">
        <div>
          <span className="hm-glass inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold text-white/90">
            <ShieldCheck className="size-4 text-[#43c98a]" aria-hidden /> Compare loans and
            insurance in one place
          </span>
          <h1 className="mt-6 text-5xl font-extrabold leading-[1.05] tracking-tight !text-white sm:text-6xl lg:text-[4.4rem]">
            Your Dream{' '}
            <span className="block">
              Loan, <span className="hm-mint-text">Made Easy</span>
            </span>
          </h1>
          <p className="mt-6 max-w-lg text-lg leading-relaxed text-white/85">
            Compare. Apply. Track. With full transparency on every rate, fee and date we show.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              to="/loans"
              className="hm-blue inline-flex h-14 items-center gap-2 rounded-full px-9 text-base font-bold text-white shadow-[0_12px_34px_rgb(61_100_255/.5)] transition hover:-translate-y-0.5 hover:brightness-110 active:scale-[.97]"
            >
              Explore Loans <ArrowRight className="size-5" aria-hidden />
            </Link>
            <Link
              to="/calculators/emi"
              className="hm-glass inline-flex h-14 items-center gap-3 rounded-full px-7 text-base font-semibold text-white transition hover:bg-white/15 active:scale-[.97]"
            >
              <Calculator className="size-5" aria-hidden /> Try EMI Calculator
            </Link>
          </div>
          <div className="mt-10 flex items-center gap-4" aria-label="At a glance">
            <span className="flex -space-x-3" aria-hidden="true">
              {[Package, Star, Wallet, ShieldCheck].map((I, i) => (
                <span
                  key={i}
                  className="grid size-11 place-items-center rounded-full border-2 border-[#0a1654] bg-gradient-to-br from-[#4f6bff] to-[#6d5efc] text-white"
                >
                  <I className="size-5" />
                </span>
              ))}
            </span>
            <p className="text-sm leading-snug text-white/85">
              {products > 0 && providers > 0 ? (
                <>
                  <strong className="block text-base text-white">{products} products</strong>from{' '}
                  {providers} lenders and insurers
                </>
              ) : (
                <strong className="text-base text-white">Free to use</strong>
              )}
            </p>
          </div>
        </div>
        <div className="relative mx-auto w-full max-w-2xl lg:max-w-none">
          <HeroVisual />
        </div>
      </div>
    </section>
  );
}

const ACCENTS = [
  'from-[#3f6bff] via-[#4a55f0] to-[#6d3df0]',
  'from-[#0fb5a6] via-[#1b8fd0] to-[#2f5be0]',
  'from-[#f2a53a] via-[#e8743c] to-[#c9407a]',
  'from-[#7a5aff] via-[#9a4ef0] to-[#d04fc4]',
  'from-[#22b8cf] via-[#2f8fe8] to-[#4a5cf0]',
];

function MockCategories({ categories }: { categories: CategoryInfo[] }) {
  const loans = categoriesOf(categories, 'LOAN').filter((c) => c.key !== 'credit_card');
  const preferred = ['home_loan', 'car_loan', 'business_loan', 'personal_loan', 'education_loan'];
  const first = preferred
    .map((k) => loans.find((c) => c.key === k))
    .filter((c): c is CategoryInfo => !!c);
  const list = [...first, ...loans.filter((c) => !first.includes(c))].slice(0, 5);
  if (!list.length) return null;
  return (
    <section className="pb-16 pt-4">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="text-xs font-bold uppercase tracking-[.18em] text-[#8fb0ff]">
              Loans
            </span>
            <h2 className="mt-2 text-3xl font-extrabold !text-white sm:text-4xl">
              Choose from Our Loan Categories
            </h2>
            <p className="mt-1 text-white/75">Find the right loan for your needs</p>
          </div>
          <Link
            to="/loans"
            className="hm-glass inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold text-white hover:bg-white/15"
          >
            View all loans <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:grid-rows-2">
          {list.map((c, i) => {
            const big = i === 0 && list.length >= 5;
            return (
              <li key={c.key} className={big ? 'lg:col-span-2 lg:row-span-2' : ''}>
                <Link
                  to={categoryPath(c)}
                  className={`hm-bento group relative flex h-full min-h-[11rem] flex-col justify-between overflow-hidden rounded-[28px] bg-gradient-to-br p-6 text-white ${ACCENTS[i % ACCENTS.length]} ${big ? 'lg:min-h-[22rem] lg:p-9' : ''}`}
                >
                  <c.icon
                    className={`pointer-events-none absolute -bottom-6 -right-4 text-white/15 transition duration-500 group-hover:-translate-y-2 group-hover:scale-110 ${big ? 'size-72' : 'size-40'}`}
                    strokeWidth={1}
                    aria-hidden
                  />
                  <span
                    className={`grid place-items-center rounded-2xl bg-white/20 ring-1 ring-white/30 backdrop-blur ${big ? 'size-16' : 'size-12'}`}
                  >
                    <c.icon className={big ? 'size-8' : 'size-6'} aria-hidden />
                  </span>
                  <span className="relative mt-8 block">
                    <span className={`block font-extrabold leading-tight ${big ? 'text-4xl' : 'text-xl'}`}>
                      {c.label}
                    </span>
                    <span
                      className={`mt-1.5 block max-w-sm text-white/85 ${big ? 'text-base' : 'line-clamp-2 text-sm'}`}
                    >
                      {c.blurb}
                    </span>
                    <span className="mt-4 inline-flex items-center gap-2 text-sm font-bold">
                      {c.productCount > 0 ? `${c.productCount} listed` : 'Explore'}
                      <span className="grid size-8 place-items-center rounded-full bg-white text-[#2a3fd0] transition group-hover:translate-x-1">
                        <ArrowRight className="size-4" aria-hidden />
                      </span>
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/** One popular-loan card. The "starting at" rate is the lowest published rate among this category's listed products, or absent. */
function ProductTile({ c }: { c: CategoryInfo }) {
  const q = useQuery({
    queryKey: pk.products({ category: c.key, pageSize: 50 }),
    queryFn: () => listProducts({ category: c.key, pageSize: 50 }),
    staleTime: 5 * 60_000,
  });
  const rates = (q.data?.items ?? [])
    .map((p) => p.loan?.minRateBps)
    .filter((r): r is number => typeof r === 'number');
  const min = rates.length ? Math.min(...rates) : null;
  return (
    <li>
      <article className="hm-pop group relative flex h-full flex-col overflow-hidden rounded-[28px] bg-white">
        <div className="hm-hero relative overflow-hidden px-6 pb-8 pt-6">
          <c.icon
            className="pointer-events-none absolute -bottom-5 -right-3 size-36 text-white/10 transition duration-500 group-hover:scale-110"
            strokeWidth={1}
            aria-hidden
          />
          <span className="grid size-12 place-items-center rounded-2xl bg-white/15 ring-1 ring-white/25">
            <c.icon className="size-6 text-white" aria-hidden />
          </span>
          <h3 className="mt-4 text-xl font-extrabold !text-white">{c.label}</h3>
          <p className="mt-1 line-clamp-2 min-h-[2.5rem] text-sm text-white/75">{c.blurb}</p>
        </div>
        <div className="relative -mt-5 flex flex-1 flex-col rounded-t-[24px] bg-white px-6 pb-6 pt-5">
          {min !== null ? (
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[#5a6788]">
                  Starting at
                </p>
                <p className="font-display text-4xl font-extrabold text-[#0a1b52]">
                  {formatBps(min)}
                  <span className="ml-1 text-sm font-semibold text-[#5a6788]">p.a.</span>
                </p>
              </div>
              <span className="rounded-full bg-[#e9faf3] px-3 py-1 text-xs font-bold text-[#057a55]">
                {c.productCount} listed
              </span>
            </div>
          ) : (
            <p className="text-sm text-[#5a6788]">
              {q.isLoading ? 'Checking rates…' : 'Rates are shown on each product'}
            </p>
          )}
          <Link
            to={categoryPath(c)}
            className="hm-blue mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl font-bold text-white shadow-[0_10px_26px_rgb(61_100_255/.35)] transition hover:brightness-110 active:scale-[.98]"
          >
            Apply Now <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </article>
    </li>
  );
}

function MockProducts({ categories }: { categories: CategoryInfo[] }) {
  const loans = categoriesOf(categories, 'LOAN');
  const pick = ['home_loan', 'car_loan', 'personal_loan']
    .map((k) => loans.find((c) => c.key === k))
    .filter((c): c is CategoryInfo => !!c);
  const three = pick.length === 3 ? pick : loans.slice(0, 3);
  if (!three.length) return null;
  return (
    <section className="hm-products py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <span className="text-xs font-bold uppercase tracking-[.18em] text-[#8fb0ff]">Popular</span>
        <h2 className="mt-2 text-3xl font-extrabold !text-white sm:text-4xl">Popular Loan Products</h2>
        <p className="mt-2 text-white/75 sm:text-lg">
          Rates are provider-supplied and indicative; the lender decides for each applicant.
        </p>
        <ul className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
          {three.map((c) => (
            <ProductTile key={c.key} c={c} />
          ))}
        </ul>
        <div className="hm-hero mt-12 flex flex-wrap items-center justify-between gap-6 rounded-[32px] p-6 sm:p-8">
          <div className="flex items-center gap-5">
            <span className="grid size-20 shrink-0 place-items-center rounded-[26px] bg-gradient-to-br from-[#4f6bff] to-[#2a3f86] shadow-[0_0_40px_rgb(79_107_255/.55)]">
              <ShieldCheck className="size-10 text-white" aria-hidden />
              <Lock className="absolute size-4 translate-y-0.5 text-white" aria-hidden />
            </span>
            <div>
              <h3 className="text-2xl font-extrabold !text-white">Your Security, Our Priority</h3>
              <p className="mt-1 text-white/80">
                Your data is encrypted and shared only with your consent.
              </p>
            </div>
          </div>
          <Link
            to="/privacy-policy"
            className="inline-flex h-12 items-center gap-2 rounded-full bg-white px-7 font-bold text-[#0a1b52] transition hover:-translate-y-0.5 active:scale-[.97]"
          >
            Learn More <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}

export function HomeMockTop() {
  const { categories } = useCategories();
  return (
    <>
      <div className="hm-hero">
        <MockHero />
        <MockCategories categories={categories} />
      </div>
      <MockProducts categories={categories} />
    </>
  );
}
