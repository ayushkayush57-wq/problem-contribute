import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getLenders, getCategoryRates, dk, type LenderListItem } from '@/features/discovery/api';
import { Reveal } from '@/components/public/Reveal';
import { HomeMockTop } from './HomeMock';
import { HomeCalculators, HomeFaq, HomeHowItWorks, HomeWhy } from './HomeTools';
import { getFaqs, listContent, pk } from '../api';
import { ProviderLogo } from '../components/ProviderLogo';
import { Seo } from '../components/Seo';
import { Container, Disclosure, INDICATIVE_NOTICE, SectionHead } from '../components/ui';

const KIND_LABEL: Record<string, string> = {
  BANK: 'banks',
  NBFC: 'NBFCs',
  HFC: 'housing finance companies',
  FINTECH: 'digital lenders',
  INSURER: 'insurers',
};

/** One ring of logos. The ring spins; each bubble counter-spins at the same speed so logos stay upright. */
function Ring({
  items,
  radius,
  dur,
  reverse = false,
  offset = 0,
}: {
  items: LenderListItem[];
  /** Radius as a % of the orbit's width (container query units). */
  radius: number;
  dur: number;
  reverse?: boolean;
  offset?: number;
}) {
  return (
    <div
      className={`lo-ring absolute inset-0 ${reverse ? 'lo-rev' : ''}`}
      style={{ ['--dur' as string]: `${dur}s` }}
    >
      <span
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#c9d4e8]"
        style={{ width: `${radius * 2}cqw`, height: `${radius * 2}cqw` }}
        aria-hidden
      />
      {items.map((l, i) => {
        const a = offset + (360 / items.length) * i;
        return (
          <div
            key={l.slug}
            className="absolute left-1/2 top-1/2"
            style={{ transform: `rotate(${a}deg) translateX(${radius}cqw) rotate(${-a}deg)` }}
          >
            <Link
              to={`/lenders/${l.slug}`}
              title={l.name}
              aria-label={`${l.name}, view profile`}
              className="lo-bubble group/b grid size-[15cqw] min-w-12 max-w-[92px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-[#fff] shadow-[0_8px_22px_rgb(10_22_51/.12)] ring-2 ring-[#ffd79a] transition hover:scale-110 hover:ring-[#1f5bff]"
            >
              <ProviderLogo
                name={l.name}
                logoUrl={l.logoUrl}
                size="md"
                decorative
                className="!size-[64%] !rounded-full !shadow-none !ring-0"
              />
            </Link>
          </div>
        );
      })}
    </div>
  );
}

function LenderStrip() {
  const q = useQuery({ queryKey: dk.lenders, queryFn: getLenders, staleTime: 5 * 60_000 });
  const list = (q.data ?? []).slice(0, 12);
  if (list.length === 0) return null;
  const inner = list.slice(0, Math.min(4, list.length));
  const outer = list.slice(inner.length);
  const kinds = [...new Set(list.map((l) => l.kind))]
    .map((k) => (k ? KIND_LABEL[k] : undefined))
    .filter(Boolean) as string[];
  const kindText =
    kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} and ${kinds[kinds.length - 1]}` : kinds[0];
  return (
    <section
      className="lo-section relative overflow-hidden py-16 sm:py-20"
      aria-labelledby="lo-title"
    >
      <div className="mx-auto grid max-w-7xl grid-cols-1 items-center gap-12 px-4 sm:px-6 lg:grid-cols-[1fr_1.15fr] lg:px-8">
        <div>
          <span className="text-xs font-bold uppercase tracking-[.18em] text-[#1f5bff]">
            Our partners
          </span>
          <h2
            id="lo-title"
            className="mt-3 text-3xl font-extrabold leading-tight !text-[#0a1633] sm:text-5xl"
          >
            Lenders and Insurers on Fincaploan
          </h2>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-[#4a5675]">
            Compare loans and insurance from {list.length} verified {kindText ?? 'providers'}, all
            in one place. See each provider’s products, rates and details before you enquire.
          </p>
          <Link
            to="/lenders"
            className="mt-8 inline-flex items-center gap-2 rounded-full bg-[#1f5bff] px-7 py-3.5 font-bold text-[#fff] shadow-[0_10px_26px_rgb(31_91_255/.3)] transition hover:-translate-y-0.5 hover:bg-[#1a4fe0]"
          >
            View all lenders <ArrowRight className="size-5" aria-hidden />
          </Link>
        </div>
        <div className="lo-orbit relative mx-auto aspect-square w-full max-w-[560px]">
          {/* centre: Fincaploan */}
          <span
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#dbe3f2]"
            style={{ width: '40cqw', height: '40cqw' }}
            aria-hidden
          />
          <span className="absolute left-1/2 top-1/2 grid size-[22cqw] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-[#fff] shadow-[0_12px_32px_rgb(31_91_255/.2)]">
            <img src="/brand/icon-192.png" alt="Fincaploan" className="size-[62%] object-contain" />
          </span>
          <Ring items={inner} radius={31} dur={40} offset={-45} />
          {outer.length > 0 && <Ring items={outer} radius={45} dur={60} reverse offset={-20} />}
        </div>
      </div>
    </section>
  );
}

const RATE_CATS: { key: string; label: string }[] = [
  { key: 'personal_loan', label: 'Personal Loan' },
  { key: 'home_loan', label: 'Home Loan' },
  { key: 'car_loan', label: 'Car Loan' },
  { key: 'business_loan', label: 'Business Loan' },
];
const pctBps = (b: number) => `${(b / 100).toFixed(2).replace(/\.?0+$/, '')}%`;

/**
 * Counts from 0 up to `bps` (basis points) once the number scrolls into view, then shows the exact rate.
 * Under reduced motion it shows the final value straight away.
 */
function CountUpRate({ bps }: { bps: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [reduced] = useState(
    () =>
      typeof window !== 'undefined' &&
      !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  const [shown, setShown] = useState<number | null>(reduced ? bps : null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced) return;
    let raf = 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        io.disconnect();
        const start = performance.now();
        const dur = 1500;
        const tick = (now: number) => {
          const t = Math.min(1, (now - start) / dur);
          const eased = 1 - (1 - t) ** 3;
          setShown(t < 1 ? bps * eased : bps);
          if (t < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [bps, reduced]);
  const final = pctBps(bps);
  const decimals = final.includes('.') ? final.split('.')[1]!.length - 1 : 0;
  const text =
    shown === null
      ? `${(0).toFixed(decimals)}%`
      : shown === bps
        ? final
        : `${(shown / 100).toFixed(decimals)}%`;
  return (
    <span ref={ref} aria-label={final} className="tabular-nums">
      <span aria-hidden>{text}</span>
    </span>
  );
}

/** One stat card: the lowest published rate in the category, with the range and lender count. */
function RateCard({ k, label, tall = false }: { k: string; label: string; tall?: boolean }) {
  const q = useQuery({
    queryKey: dk.rates(k),
    queryFn: () => getCategoryRates(k),
    staleTime: 5 * 60_000,
  });
  const rows = (q.data?.lenders ?? []).filter((x) => x.minRateBps != null);
  const min = rows.length ? Math.min(...rows.map((x) => x.minRateBps!)) : null;
  const max = rows.length ? Math.max(...rows.map((x) => x.maxRateBps ?? x.minRateBps!)) : null;
  return (
    <Link
      to={`/rates/${k}`}
      className={`ir-card group flex flex-col items-center justify-center rounded-[22px] bg-[#fff] px-6 py-8 text-center transition hover:-translate-y-1 ${tall ? 'lg:min-h-[270px]' : 'lg:min-h-[200px]'}`}
    >
      <span className="text-xs font-semibold uppercase tracking-[.16em] text-[#6b7694]">
        {min !== null ? 'Starting from' : 'Indicative rates'}
      </span>
      <span className="mt-1 text-5xl font-extrabold tracking-tight text-[#0b1747] sm:text-6xl">
        {min !== null ? <CountUpRate bps={min} /> : '—'}
      </span>
      <span className="mt-2 text-xl font-semibold text-[#0b1747] group-hover:text-[#1f5bff]">
        {label} <span className="text-base font-medium text-[#6b7694]">p.a.</span>
      </span>
      <span className="mt-2 max-w-[30ch] text-sm leading-relaxed text-[#5a6788]">
        {min !== null && max !== null
          ? `${pctBps(min)} to ${pctBps(max)} across ${rows.length} ${rows.length === 1 ? 'lender' : 'lenders'}, as published by each provider.`
          : q.isLoading
            ? 'Loading published rates…'
            : 'Rates are shown on each product page.'}
      </span>
    </Link>
  );
}

function RatesStrip() {
  return (
    <section
      className="ir-section relative overflow-hidden py-16 sm:py-20"
      aria-labelledby="ir-title"
    >
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-end gap-6 lg:grid-cols-2 lg:gap-16">
          <h2
            id="ir-title"
            className="text-3xl font-extrabold leading-tight !text-[#fff] sm:text-5xl"
          >
            Indicative Interest Rates on Popular Loans
          </h2>
          <p className="text-lg leading-relaxed text-[#c8d3f5]">
            See where interest rates start for personal, home, car and business loans, using figures
            published by verified banks and NBFCs. Compare lenders before you enquire.
          </p>
        </div>

        <div className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-5">
            <RateCard k={RATE_CATS[0]!.key} label={RATE_CATS[0]!.label} />
            <img
              src="/how/side.jpg"
              alt="Couple comparing loan rates on a phone"
              width={640}
              height={820}
              loading="lazy"
              className="h-64 w-full rounded-[22px] object-cover lg:h-[300px]"
            />
          </div>
          <div className="flex flex-col gap-5">
            <RateCard k={RATE_CATS[1]!.key} label={RATE_CATS[1]!.label} tall />
            <RateCard k={RATE_CATS[2]!.key} label={RATE_CATS[2]!.label} tall />
          </div>
          <div className="flex flex-col gap-5 sm:col-span-2 lg:col-span-1">
            <img
              src="/banners/business.jpg"
              alt="Small business owner at his food stall"
              width={1400}
              height={900}
              loading="lazy"
              className="h-64 w-full rounded-[22px] object-cover lg:h-[300px]"
            />
            <RateCard k={RATE_CATS[3]!.key} label={RATE_CATS[3]!.label} />
          </div>
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
          <p className="max-w-3xl text-xs leading-relaxed text-[#9aa7d6]">
            Rates are provider-supplied and indicative, not an offer. The lender decides the final
            rate for each applicant based on their profile.
          </p>
          <Link
            to="/rates"
            className="inline-flex items-center gap-2 rounded-full bg-[#fff] px-6 py-3 text-sm font-bold text-[#0b1747] transition hover:-translate-y-0.5"
          >
            View all rates <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>
    </section>
  );
}

export default function Home() {
  const faqs = useQuery({ queryKey: pk.faqs(), queryFn: () => getFaqs() });
  const learnQuery = { type: 'ARTICLE', pageSize: 3 } as const;
  const learn = useQuery({
    queryKey: pk.contentList(learnQuery),
    queryFn: () => listContent(learnQuery),
    staleTime: 5 * 60_000,
  });
  const articles = learn.data?.items ?? [];

  return (
    <>
      <Seo
        title="Compare loans and insurance"
        description="Discover and compare loans and insurance products with provider-supplied details, then send a single enquiry."
        canonical="/"
      />
      <HomeMockTop />
      <div className="hm-rest">
        <LenderStrip />
        <RatesStrip />
        <HomeCalculators />
        <HomeHowItWorks />

        <HomeWhy />

        {articles.length > 0 && (
          <section className="section-y">
            <Container>
              <SectionHead
                title="Learn"
                sub="Guides from our editorial team."
                action={
                  <Link to="/learn" className="u-link text-sm font-semibold text-brand">
                    All guides
                  </Link>
                }
              />
              <ul className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {articles.map((a, i) => (
                  <Reveal as="li" key={a.slug} index={i}>
                    <Link to={`/content/${a.slug}`} className="card-premium block h-full p-5">
                      <h3 className="font-bold text-navy">{a.title}</h3>
                      {a.excerpt && (
                        <p className="mt-2 line-clamp-3 text-sm text-muted">{a.excerpt}</p>
                      )}
                    </Link>
                  </Reveal>
                ))}
              </ul>
            </Container>
          </section>
        )}

        <HomeFaq items={faqs.data?.map((f) => ({ q: f.question, a: f.answer }))} />

        <Container className="pb-4">
          <Disclosure>
            {INDICATIVE_NOTICE} Calculators and comparisons are illustrative and are not an offer or
            a recommendation.
          </Disclosure>
        </Container>
      </div>
    </>
  );
}
