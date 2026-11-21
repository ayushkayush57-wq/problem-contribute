import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Calculator, Lock, Package, ShieldCheck, Star, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getLenders, dk } from '@/features/discovery/api';
import { formatBps } from '@/lib/formatting';
import { listProducts, pk } from '../api';
import { categoriesOf, categoryPath, useCategories, type CategoryInfo } from '../categories';
import './home-mock.css';

/** Decorative night-time house for the hero. Purely illustrative (aria-hidden); it carries no claim about any product. */
function HeroHouse() {
  const win = (x: number, y: number, w: number, h: number, d = 0) => (
    <rect
      key={`${x}${y}`}
      x={x}
      y={y}
      width={w}
      height={h}
      rx="2"
      fill="url(#hmw)"
      className="hm-window"
      style={{ animationDelay: `${d}s` }}
    />
  );
  return (
    <svg viewBox="0 0 560 420" className="h-auto w-full" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="hmw" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffe9b0" />
          <stop offset="1" stopColor="#f2a93b" />
        </linearGradient>
        <linearGradient id="hmb" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1f2f66" />
          <stop offset="1" stopColor="#0b1538" />
        </linearGradient>
        <linearGradient id="hmg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0f3b2e" />
          <stop offset="1" stopColor="#071d18" />
        </linearGradient>
        <radialGradient id="hmh" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#7d8cff" stopOpacity=".55" />
          <stop offset="1" stopColor="#7d8cff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="300" cy="190" rx="270" ry="200" fill="url(#hmh)" />
      <path d="M0 365 Q140 325 300 350 T560 345 V420 H0Z" fill="url(#hmg)" />
      <ellipse cx="300" cy="372" rx="210" ry="14" fill="#f2a93b" opacity=".18" />
      <g>
        <path
          d="M110 262 L110 140 L300 66 L480 140 L480 262Z"
          fill="url(#hmb)"
          stroke="#6f86ff"
          strokeWidth="2"
        />
        <path
          d="M92 146 L300 50 L498 146 L478 162 L300 84 L112 162Z"
          fill="#33498f"
          stroke="#8aa0ff"
          strokeWidth="2"
        />
        <rect
          x="136"
          y="170"
          width="92"
          height="82"
          rx="4"
          fill="#0b1538"
          stroke="#8aa0ff"
          strokeWidth="2"
        />
        <rect
          x="248"
          y="170"
          width="106"
          height="82"
          rx="4"
          fill="#0b1538"
          stroke="#8aa0ff"
          strokeWidth="2"
        />
        <rect
          x="374"
          y="170"
          width="84"
          height="82"
          rx="4"
          fill="#0b1538"
          stroke="#8aa0ff"
          strokeWidth="2"
        />
        {win(142, 176, 80, 70, 0)}
        {win(254, 176, 94, 70, 1)}
        {win(380, 176, 72, 70, 2)}
        <rect
          x="286"
          y="98"
          width="30"
          height="40"
          rx="3"
          fill="#0b1538"
          stroke="#8aa0ff"
          strokeWidth="2"
        />
        {win(290, 102, 22, 32, 1.5)}
        <rect x="104" y="262" width="382" height="12" fill="#26397d" />
        <rect x="80" y="274" width="430" height="10" rx="3" fill="#3b4f9c" />
        <rect x="270" y="284" width="50" height="8" fill="#26397d" opacity=".7" />
      </g>
      <g fill="#071d18">
        <ellipse cx="58" cy="305" rx="38" ry="62" />
        <ellipse cx="528" cy="295" rx="34" ry="72" />
        <ellipse cx="512" cy="335" rx="40" ry="30" />
      </g>
    </svg>
  );
}

function MockHero() {
  return (
    <section className="relative isolate overflow-hidden">
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-8 px-4 pb-12 pt-10 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:px-8 lg:pb-20 lg:pt-16">
        <div>
          <span className="hm-glass inline-flex items-center rounded-full px-4 py-1.5 text-sm font-semibold text-white/90">
            Secure • Simple • Smart
          </span>
          <h1 className="mt-6 text-5xl font-extrabold leading-[1.05] tracking-tight !text-white sm:text-6xl lg:text-[4.2rem]">
            Unlock Your <span className="hm-gold-text block">Financial Freedom</span>
          </h1>
          <p className="mt-6 max-w-md text-lg text-white/85">
            Get the best loan solutions tailored for your needs.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              to="/loans"
              className="hm-gold inline-flex h-14 items-center gap-2 rounded-full px-8 text-base font-bold text-[#3a2a05] shadow-[0_10px_30px_rgb(232_177_60/.4)] transition hover:-translate-y-0.5 hover:brightness-105 active:scale-[.97]"
            >
              Explore Loans <ArrowRight className="size-5" aria-hidden />
            </Link>
            <Link
              to="/calculators/emi"
              className="hm-glass inline-flex h-14 items-center gap-3 rounded-full pl-2 pr-7 text-base font-semibold text-white transition hover:bg-white/15 active:scale-[.97]"
            >
              <span className="grid size-10 place-items-center rounded-full bg-white/15">
                <Calculator className="size-5" aria-hidden />
              </span>
              Try EMI calculator
            </Link>
          </div>
        </div>
        <div className="relative mx-auto w-full max-w-xl lg:max-w-none">
          <HeroHouse />
        </div>
      </div>
    </section>
  );
}

/** Three figures, each computed from live data or a plain true statement. Nothing is invented. */
function MockStats() {
  const { categories } = useCategories();
  const lenders = useQuery({ queryKey: dk.lenders, queryFn: getLenders, staleTime: 5 * 60_000 });
  const products = categories.reduce((n, c) => n + c.productCount, 0);
  const providers = lenders.data?.length ?? 0;
  const items: { icon: typeof Star; big: string; small: string }[] = [
    { icon: Package, big: products > 0 ? String(products) : '—', small: 'Products listed' },
    { icon: Star, big: providers > 0 ? String(providers) : '—', small: 'Lenders & insurers' },
    { icon: Wallet, big: 'Free', small: 'To use, always' },
  ];
  return (
    <section className="pb-10" aria-label="At a glance">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <ul className="hm-glass grid grid-cols-1 divide-y divide-white/10 rounded-[28px] p-2 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          {items.map(({ icon: I, big, small }) => (
            <li key={small} className="flex items-center gap-4 px-6 py-5">
              <span className="hm-gold grid size-14 shrink-0 place-items-center rounded-full text-[#3a2a05]">
                <I className="size-6" aria-hidden />
              </span>
              <span>
                <span className="block font-display text-3xl font-extrabold text-white">{big}</span>
                <span className="text-sm text-white/75">{small}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function MockCategories({ categories }: { categories: CategoryInfo[] }) {
  const loans = categoriesOf(categories, 'LOAN').filter((c) => c.key !== 'credit_card');
  const preferred = ['home_loan', 'car_loan', 'business_loan', 'personal_loan', 'education_loan'];
  const first = preferred
    .map((k) => loans.find((c) => c.key === k))
    .filter((c): c is CategoryInfo => !!c);
  const list = [...first, ...loans.filter((c) => !first.includes(c))].slice(0, 5);
  if (!list.length) return null;
  return (
    <section className="pb-14">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="hm-glass rounded-[32px] p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-3xl font-extrabold !text-white">
                Choose from Our Loan Categories
              </h2>
              <p className="mt-1 text-white/75">Find the right loan for your needs</p>
            </div>
            <Link
              to="/loans"
              className="hm-glass inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold text-white hover:bg-white/15"
            >
              View All <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
          <ul className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {list.map((c) => (
              <li key={c.key}>
                <Link
                  to={categoryPath(c)}
                  className="hm-glass hm-tile flex h-full flex-col items-center gap-3 rounded-[22px] px-3 py-6 text-center text-white"
                >
                  <span className="grid size-16 place-items-center rounded-2xl bg-gradient-to-br from-[#4f6bff]/60 to-[#6d5efc]/40 ring-1 ring-white/20">
                    <c.icon className="size-8" aria-hidden />
                  </span>
                  <span className="text-base font-bold leading-tight">{c.label}</span>
                  <span className="grid size-8 place-items-center rounded-full bg-white/15">
                    <ArrowRight className="size-4" aria-hidden />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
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
      <div className="hm-card overflow-hidden rounded-[28px] p-3">
        <div className="hm-hero relative grid h-40 place-items-center overflow-hidden rounded-[20px]">
          <c.icon className="size-20 text-white/90" strokeWidth={1.2} aria-hidden />
          <span
            className="pointer-events-none absolute -right-8 -top-8 size-32 rounded-full bg-[#6d5efc]/40 blur-2xl"
            aria-hidden
          />
        </div>
        <div className="px-3 pb-3 pt-5">
          <h3 className="text-xl font-extrabold text-ink">{c.label}</h3>
          {min !== null ? (
            <>
              <p className="mt-3 text-sm text-muted">Starting at</p>
              <p className="font-display text-3xl font-extrabold text-ink">
                {formatBps(min)} <span className="text-base font-semibold text-muted">p.a.</span>
              </p>
            </>
          ) : (
            <p className="mt-3 text-sm text-muted">
              {q.isLoading ? 'Checking rates…' : 'Rates are shown on each product'}
            </p>
          )}
          <Link
            to={categoryPath(c)}
            className="mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#e6ecff] font-bold text-brand-deep transition hover:bg-[#d6e0ff] active:scale-[.98] dark:bg-white/10 dark:text-white"
          >
            Apply Now <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>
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
        <h2 className="text-3xl font-extrabold !text-ink sm:text-4xl">Popular Loan Products</h2>
        <p className="mt-2 text-muted sm:text-lg">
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
        <MockStats />
        <MockCategories categories={categories} />
      </div>
      <MockProducts categories={categories} />
    </>
  );
}
