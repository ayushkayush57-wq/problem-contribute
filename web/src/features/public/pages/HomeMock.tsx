import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Calculator, Lock, Package, ShieldCheck, Star, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getLenders, dk } from '@/features/discovery/api';
import { formatBps } from '@/lib/formatting';
import { listProducts, pk } from '../api';
import { categoriesOf, categoryPath, useCategories, type CategoryInfo } from '../categories';
import './home-mock.css';

/** Decorative hero illustration: phone on a glowing podium, coins, a rising arrow, a house, a tree and a car. aria-hidden: it makes no claim. */
function HeroArt() {
  const coin = (x: number, y: number, r: number, rot: number) => (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      <ellipse rx={r} ry={r * 0.92} fill="url(#hac)" stroke="#b97d12" strokeWidth="2" />
      <ellipse
        rx={r * 0.7}
        ry={r * 0.62}
        fill="none"
        stroke="#fff3c4"
        strokeOpacity=".7"
        strokeWidth="2"
      />
      <text textAnchor="middle" y={r * 0.28} fontSize={r * 0.9} fontWeight="800" fill="#9a6508">
        ₹
      </text>
    </g>
  );
  return (
    <svg viewBox="0 0 620 470" className="h-auto w-full" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="hac" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffe9a0" />
          <stop offset="1" stopColor="#e3a423" />
        </linearGradient>
        <linearGradient id="hap" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4d7bff" />
          <stop offset="1" stopColor="#2b3fc4" />
        </linearGradient>
        <linearGradient id="har" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#3158ff" />
          <stop offset="1" stopColor="#8fb0ff" />
        </linearGradient>
        <linearGradient id="hasc" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#e4eaff" />
        </linearGradient>
        <linearGradient id="hab" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a3a8f" />
          <stop offset="1" stopColor="#141f5c" />
        </linearGradient>
        <radialGradient id="hag" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#5b7bff" stopOpacity=".55" />
          <stop offset="1" stopColor="#5b7bff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="hat" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#bcd0ff" />
          <stop offset="1" stopColor="#5d78d6" />
        </linearGradient>
      </defs>
      <ellipse cx="310" cy="240" rx="300" ry="230" fill="url(#hag)" />
      <ellipse
        cx="310"
        cy="235"
        rx="250"
        ry="200"
        fill="none"
        stroke="#6f8cff"
        strokeOpacity=".25"
      />
      <ellipse
        cx="310"
        cy="235"
        rx="200"
        ry="165"
        fill="none"
        stroke="#6f8cff"
        strokeOpacity=".18"
      />
      {/* arrow */}
      <g>
        <path d="M470 150 L560 62 L548 52 L598 40 L588 92 L576 80 L486 168Z" fill="url(#har)" />
      </g>
      {/* house */}
      <g>
        <rect x="448" y="236" width="150" height="124" fill="#dfe6ff" />
        <path d="M436 242 L520 170 L612 242Z" fill="#b5503a" />
        <path d="M436 242 L520 170 L612 242 L600 246 L520 182 L448 246Z" fill="#7a2f22" />
        <rect x="462" y="262" width="30" height="40" rx="3" fill="#ffd27a" />
        <rect x="506" y="262" width="30" height="40" rx="3" fill="#ffd27a" />
        <rect x="550" y="262" width="30" height="40" rx="3" fill="#ffd27a" />
        <rect x="462" y="316" width="30" height="40" rx="3" fill="#ffd27a" />
        <rect x="520" y="316" width="30" height="40" rx="3" fill="#8aa0e8" />
        <rect x="440" y="352" width="170" height="10" fill="#8a96c4" />
      </g>
      {/* tree */}
      <g>
        <rect x="104" y="318" width="12" height="54" fill="#5b3b24" />
        <ellipse cx="110" cy="276" rx="46" ry="58" fill="#2f8a4a" />
        <ellipse cx="96" cy="262" rx="24" ry="30" fill="#49b06a" opacity=".8" />
      </g>
      {/* podium */}
      <ellipse cx="310" cy="408" rx="190" ry="40" fill="#cfd8ff" />
      <ellipse cx="310" cy="398" rx="190" ry="40" fill="#e9eeff" stroke="#8fb0ff" strokeWidth="3" />
      <ellipse cx="310" cy="394" rx="150" ry="28" fill="#c9d4ff" />
      <ellipse
        cx="310"
        cy="392"
        rx="190"
        ry="42"
        fill="none"
        stroke="#7fa0ff"
        strokeOpacity=".85"
        strokeWidth="4"
      />
      {/* phone */}
      <g transform="rotate(-4 310 230)">
        <rect
          x="205"
          y="38"
          width="210"
          height="370"
          rx="34"
          fill="#0d163f"
          stroke="#7d92d8"
          strokeWidth="4"
        />
        <rect x="214" y="48" width="192" height="350" rx="26" fill="url(#hasc)" />
        <rect x="278" y="56" width="64" height="16" rx="8" fill="#0d163f" />
        <circle cx="310" cy="128" r="36" fill="#43c98a" />
        <path
          d="M293 128 L306 141 L330 114"
          fill="none"
          stroke="#fff"
          strokeWidth="8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <text x="310" y="196" textAnchor="middle" fontSize="19" fontWeight="800" fill="#16225e">
          Loan Approved!
        </text>
        <text x="310" y="242" textAnchor="middle" fontSize="30" fontWeight="800" fill="#16225e">
          ₹5,00,000
        </text>
        <rect x="262" y="262" width="96" height="3" rx="2" fill="#c6d0ee" />
        <rect x="236" y="300" width="148" height="44" rx="22" fill="url(#hap)" />
        <text x="310" y="328" textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff">
          Congratulations!
        </text>
      </g>
      {/* coins */}
      {coin(176, 96, 30, -18)}
      {coin(180, 326, 34, 14)}
      {/* car */}
      <g transform="translate(420 330)">
        <path
          d="M8 56 Q14 26 52 22 L96 20 Q130 20 150 34 L176 40 Q196 44 196 62 L196 70 L8 70Z"
          fill="url(#hat)"
        />
        <path d="M58 26 L94 22 Q116 22 132 34 L58 34Z" fill="#1d2a66" opacity=".85" />
        <circle cx="52" cy="72" r="17" fill="#0b1235" />
        <circle cx="52" cy="72" r="8" fill="#9aa8d8" />
        <circle cx="150" cy="72" r="17" fill="#0b1235" />
        <circle cx="150" cy="72" r="8" fill="#9aa8d8" />
        <rect x="176" y="48" width="18" height="8" rx="3" fill="#ffe9a0" />
      </g>
      <circle cx="560" cy="40" r="3" fill="#ffe9a0" />
      <circle cx="90" cy="180" r="2" fill="#cfe0ff" />
      <circle cx="500" cy="120" r="2" fill="#cfe0ff" />
    </svg>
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
          <HeroArt />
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
        <MockCategories categories={categories} />
      </div>
      <MockProducts categories={categories} />
    </>
  );
}
