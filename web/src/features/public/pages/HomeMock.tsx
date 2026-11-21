import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Calculator, Lock, Package, ShieldCheck, Star, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getLenders, dk } from '@/features/discovery/api';
import { formatBps } from '@/lib/formatting';
import { listProducts, pk } from '../api';
import { categoriesOf, categoryPath, useCategories, type CategoryInfo } from '../categories';
import heroArt from '@/assets/hero-art.png';
import './home-mock.css';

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
        <div className="hm-art-wrap relative mx-auto w-full max-w-2xl lg:max-w-none">
          <img
            src={heroArt}
            alt=""
            width={1294}
            height={1048}
            className="hm-art h-auto w-full select-none"
            draggable={false}
          />
        </div>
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
        <h2 className="text-3xl font-extrabold !text-white sm:text-4xl">Popular Loan Products</h2>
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
        <MockCategories categories={categories} />
      </div>
      <MockProducts categories={categories} />
    </>
  );
}
