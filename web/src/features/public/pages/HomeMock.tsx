import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BadgeCheck,
  Calculator,
  Headset,
  Landmark,
  Package,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { getLenders, dk } from '@/features/discovery/api';
import { formatBps } from '@/lib/formatting';
import { listProducts, pk } from '../api';
import { categoriesOf, categoryPath, useCategories, type CategoryInfo } from '../categories';
import { HomeBanners } from './HomeBanners';
import { HomeCategories } from './HomeCategories';
import { HomeOffers } from './HomeOffers';
import './home-mock.css';

const TRUST = [
  { icon: Zap, label: 'Quick', sub: 'Application' },
  { icon: ShieldCheck, label: 'Secure', sub: '& Transparent' },
  { icon: BadgeCheck, label: 'Free', sub: 'to Compare' },
];

/**
 * Light hero after the supplied reference: headline left, photo bleeding in from the right, stats band below.
 * The stats use live counts (products, providers) rather than marketing figures.
 */
function MockHero() {
  const { categories } = useCategories();
  const lenders = useQuery({ queryKey: dk.lenders, queryFn: getLenders, staleTime: 5 * 60_000 });
  const products = categories.reduce((n, c) => n + c.productCount, 0);
  const providers = lenders.data?.length ?? 0;
  const stats = [
    {
      icon: Package,
      value: products > 0 ? `${products}+` : 'Loans & Cover',
      label: products > 0 ? 'Products Listed' : 'Compared in One Place',
    },
    {
      icon: Landmark,
      value: providers > 0 ? `${providers}` : 'Verified',
      label: 'Lenders & Insurers',
    },
    { icon: Headset, value: 'Dedicated Support', label: 'Always Here to Help' },
  ];
  return (
    <section className="hm-lhero relative isolate overflow-hidden">
      {/* photo: full-bleed on the right at lg, a rounded card under the copy on small screens */}
      <div
        className="pointer-events-none absolute inset-y-0 right-0 hidden w-[56%] lg:block"
        aria-hidden
      >
        <img
          src="/hero/hero-person.jpg"
          alt=""
          className="size-full object-cover object-[60%_25%]"
        />
        <span className="hm-lhero-fade absolute inset-0" />
      </div>
      <div className="relative mx-auto max-w-7xl px-4 pb-10 pt-10 sm:px-6 lg:px-8 lg:pb-20 lg:pt-16">
        <div className="max-w-xl lg:max-w-[640px]">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#dfe6f6] bg-white/80 px-3.5 py-1.5 text-sm font-semibold text-[#1d2a4d] shadow-sm backdrop-blur">
            <ShieldCheck className="size-4 text-[#1aa96b]" aria-hidden /> Secure &amp; Trusted
          </span>
          <h1 className="mt-6 text-[2.6rem] font-extrabold leading-[1.08] tracking-tight !text-[#0a1633] sm:text-6xl lg:text-[3.8rem]">
            Your Financial Goals, Our Support{' '}
            <span className="mt-1 flex items-center gap-3 text-[#1f5bff]">
              <span className="h-[3px] w-10 shrink-0 rounded bg-[#1f5bff] sm:w-14" aria-hidden />
              Made Simple
            </span>
          </h1>
          <p className="mt-6 max-w-md text-lg leading-relaxed text-[#3b4664]">
            Compare loans, check eligibility and apply online with complete transparency.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              to="/loans"
              className="inline-flex items-center gap-2 rounded-full bg-[#1f5bff] px-8 py-3.5 text-base font-bold text-white shadow-[0_10px_28px_rgb(31_91_255/.35)] transition hover:-translate-y-0.5 hover:bg-[#1a4fe0] active:scale-[.97]"
            >
              Explore Loans <ArrowRight className="size-5" aria-hidden />
            </Link>
            <Link
              to="/calculators/emi"
              className="inline-flex items-center gap-2.5 rounded-full border-2 border-[#1f5bff] bg-white/70 px-7 py-3 text-base font-bold text-[#0a1633] backdrop-blur transition hover:bg-[#eef3ff] active:scale-[.97]"
            >
              <Calculator className="size-5 text-[#1f5bff]" aria-hidden /> Try EMI Calculator
            </Link>
          </div>
          <ul className="mt-10 grid grid-cols-3 items-center text-[12px] leading-tight text-[#3b4664] sm:flex sm:text-[13px]">
            {TRUST.map(({ icon: I, label, sub }, i) => (
              <li
                key={label}
                className={`flex flex-col items-start gap-1.5 pr-3 sm:flex-row sm:items-center sm:gap-2.5 sm:pr-5 ${i ? 'border-l border-[#d5dcec] pl-3 sm:pl-5' : ''}`}
              >
                <I className="size-5 text-[#0a1633]" aria-hidden />
                <span>
                  {label}
                  <br />
                  {sub}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <img
          src="/hero/hero-person.jpg"
          alt=""
          aria-hidden
          className="mt-10 aspect-[4/3] w-full rounded-3xl object-cover shadow-[0_18px_50px_rgb(10_22_51/.15)] lg:hidden"
        />
      </div>
      <div className="relative border-t border-[#e3e9f6] bg-[#f1f5fd]/95 backdrop-blur">
        <ul className="mx-auto grid max-w-7xl grid-cols-1 gap-5 px-4 py-6 sm:grid-cols-3 sm:gap-0 sm:px-6 lg:px-8">
          {stats.map(({ icon: I, value, label }, i) => (
            <li
              key={value}
              className={`flex items-center gap-4 sm:justify-center ${i ? 'sm:border-l sm:border-[#d5dcec]' : ''}`}
            >
              <I className="size-9 shrink-0 text-[#1f5bff]" strokeWidth={1.8} aria-hidden />
              <span>
                <span className="block text-xl font-extrabold text-[#0a1633]">{value}</span>
                <span className="block text-sm text-[#4a5675]">{label}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

interface Popular {
  key: string;
  title: string;
  text: string;
  img: string;
  alt: string;
  /** CSS object-position, so the subject stays clear of the text at the top. */
  focus: string;
}

/** Photos in /public/popular (Unsplash License: free for commercial use, no attribution required). */
const POPULAR: Popular[] = [
  {
    key: 'personal_loan',
    title: 'Personal Loans',
    text: 'Instant loans for weddings, travel and medical bills, fully online.',
    img: 'personal.jpg',
    alt: 'Smiling couple in Indian wedding attire',
    focus: '50% 70%',
  },
  {
    key: 'home_loan',
    title: 'Home Loans',
    text: 'Compare home loan rates to buy, build or renovate your home.',
    img: 'home.jpg',
    alt: 'Modern two-storey home with a garden',
    focus: '50% 40%',
  },
  {
    key: 'car_loan',
    title: 'Car Loans',
    text: 'New and used car loans with flexible tenures.',
    img: 'car.jpg',
    alt: 'White SUV parked in an open field',
    focus: '50% 40%',
  },
  {
    key: 'business_loan',
    title: 'Business Loans',
    text: 'Working capital and MSME loans to grow your business.',
    img: 'business.jpg',
    alt: 'Small business owner at his food stall',
    focus: '50% 75%',
  },
];

/** Tall photo card after the reference. Shows the lowest published rate for the category when one is listed. */
function PopularCard({ p, c }: { p: Popular; c?: CategoryInfo }) {
  const q = useQuery({
    queryKey: pk.products({ category: p.key, pageSize: 50 }),
    queryFn: () => listProducts({ category: p.key, pageSize: 50 }),
    staleTime: 5 * 60_000,
  });
  const rates = (q.data?.items ?? [])
    .map((x) => x.loan?.minRateBps)
    .filter((r): r is number => typeof r === 'number');
  const min = rates.length ? Math.min(...rates) : null;
  const to = c ? categoryPath(c) : `/loans/${p.key}`;
  return (
    <li className="w-[78%] shrink-0 snap-center sm:w-auto">
      <Link
        to={to}
        className="pp-card group relative block aspect-[0.64] overflow-hidden rounded-[22px] bg-[#1d2333]"
      >
        <img
          src={`/popular/${p.img}`}
          alt={p.alt}
          width={900}
          height={1240}
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover transition duration-700 group-hover:scale-105"
          style={{ objectPosition: p.focus }}
        />
        <span className="pp-shade absolute inset-0" aria-hidden />
        <span className="relative flex h-full flex-col items-center px-6 pb-7 pt-8 text-center text-[#fff] sm:pt-10">
          <span className="pp-reveal pp-from-top flex flex-col items-center">
            <h3 className="text-[1.75rem] font-bold leading-tight !text-[#fff] sm:text-3xl">
              {p.title}
            </h3>
            <span className="mt-2 block max-w-[26ch] text-[15px] leading-snug text-[#fff]/85">
              {p.text}
            </span>
          </span>
          <span className="pp-reveal pp-from-bottom mt-auto flex flex-col items-center gap-3">
            {min !== null && (
              <span className="rounded-full bg-[#fff]/15 px-3.5 py-1.5 text-xs font-semibold backdrop-blur">
                Rates from {formatBps(min)} p.a.
              </span>
            )}
            <span className="inline-flex items-center gap-2 rounded-full bg-[#fff] px-6 py-3 text-sm font-bold text-[#0a1633] shadow-[0_10px_24px_rgb(0_0_0/.3)] transition group-hover:gap-3">
              <span>
                Explore<span className="hidden sm:inline"> {p.title}</span>
              </span>
              <ArrowRight className="size-4" aria-hidden />
            </span>
          </span>
        </span>
      </Link>
    </li>
  );
}

function MockProducts({ categories }: { categories: CategoryInfo[] }) {
  const loans = categoriesOf(categories, 'LOAN');
  return (
    <section className="pp-section py-16 sm:py-20" aria-labelledby="pp-title">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-3xl text-center">
          <h2
            id="pp-title"
            className="text-3xl font-extrabold leading-tight !text-[#fff] sm:text-5xl"
          >
            <span className="text-[#8fb0ff]">Popular loans.</span> Smarter choices.
          </h2>
          <p className="mt-4 text-[#c8d3f5] sm:text-lg">
            Compare the most-applied-for loans from verified banks and NBFCs. Rates are
            provider-supplied and the lender decides for each applicant.
          </p>
          <Link
            to="/loans"
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#1f5bff] px-8 py-3.5 font-bold text-[#fff] shadow-[0_10px_26px_rgb(31_91_255/.45)] transition hover:-translate-y-0.5 hover:bg-[#3d6dff]"
          >
            Compare all loans
          </Link>
        </div>
        <ul className="pp-strip -mx-4 mt-10 flex snap-x snap-mandatory gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:gap-5 sm:overflow-visible sm:px-0 lg:grid-cols-4">
          {POPULAR.map((p) => (
            <PopularCard key={p.key} p={p} c={loans.find((c) => c.key === p.key)} />
          ))}
        </ul>
      </div>
    </section>
  );
}

export function HomeMockTop() {
  const { categories } = useCategories();
  return (
    <>
      <MockHero />
      <HomeBanners />
      <HomeCategories />
      <HomeOffers />
      <MockProducts categories={categories} />
    </>
  );
}
