import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Calculator,
  Check,
  ClipboardList,
  Eye,
  GitCompareArrows,
  Home,
  ListOrdered,
  Lock,
  Search,
  Send,
  ShieldCheck,
  Wallet,
  type LucideIcon,
  Briefcase,
  CalendarDays,
  Coins,
  Lightbulb,
  User,
  Zap,
  FileText,
  Landmark,
  MessageCircleQuestion,
  Minus,
  Percent,
  Plus,
} from 'lucide-react';
import { Helmet } from 'react-helmet-async';
import { Link } from 'react-router-dom';
import { jsonLd as toJsonLd } from '../components/Seo';

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const lakhs = (n: number) =>
  n >= 1e7
    ? `₹${(n / 1e7).toFixed(n % 1e7 ? 2 : 0)} Cr`
    : n >= 1e5
      ? `₹${(n / 1e5).toFixed(n % 1e5 ? 1 : 0)} L`
      : inr(n);

const emiOf = (p: number, annualPct: number, months: number) => {
  const r = annualPct / 1200;
  return r === 0 ? p / months : (p * r * (1 + r) ** months) / ((1 + r) ** months - 1);
};

interface LoanType {
  key: string;
  label: string;
  icon: LucideIcon;
  amount: [number, number, number];
  amountStep: number;
  months: [number, number, number];
  monthsStep: number;
  rate: [number, number, number];
  img: string;
  alt: string;
  more: string;
}

/** Ranges are typical market bands for illustration; defaults are mid-range examples, not offers. */
const LOAN_TYPES: LoanType[] = [
  {
    key: 'personal',
    label: 'Personal Loan',
    icon: User,
    amount: [100000, 5000000, 500000],
    amountStep: 10000,
    months: [6, 84, 36],
    monthsStep: 6,
    rate: [8, 24, 10.5],
    img: '/offers/instant-loan.png',
    alt: 'Happy man holding cash from a personal loan',
    more: '/calculators/emi',
  },
  {
    key: 'home',
    label: 'Home Loan',
    icon: Home,
    amount: [500000, 50000000, 3000000],
    amountStep: 100000,
    months: [60, 360, 240],
    monthsStep: 12,
    rate: [7, 15, 8.5],
    img: '/offers/home-loan.png',
    alt: 'Model house on a stack of money',
    more: '/calculators/home-loan-eligibility',
  },
  {
    key: 'business',
    label: 'Business Loan',
    icon: Briefcase,
    amount: [100000, 10000000, 1000000],
    amountStep: 50000,
    months: [12, 84, 48],
    monthsStep: 6,
    rate: [10, 26, 15],
    img: '/offers/business-loan.png',
    alt: 'Briefcase with gold coins',
    more: '/calculators/emi',
  },
];

const tenure = (m: number) => (m >= 24 && m % 12 === 0 ? `${m / 12} years` : `${m} months`);

function Slider({
  label,
  value,
  display,
  min,
  max,
  step,
  minLabel,
  maxLabel,
  onChange,
}: {
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  minLabel: string;
  maxLabel: string;
  onChange: (n: number) => void;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  const id = `emi-${label.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <div>
          <label htmlFor={id} className="text-sm font-semibold text-[#1d2a4d]">
            {label}
          </label>
          <p className="mt-1 text-2xl font-extrabold text-[#0a1633]" aria-hidden>
            {display}
          </p>
        </div>
        <span className="mb-1 rounded-full bg-[#eef3fb] px-3 py-1 text-xs font-semibold text-[#4a5675]">
          {minLabel} – {maxLabel}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={display}
        onChange={(e) => onChange(Number(e.target.value))}
        className="ht-range mt-3 w-full"
        style={{ background: `linear-gradient(90deg, #1f5bff ${pct}%, #dfe6f4 ${pct}%)` }}
      />
      <div className="mt-1.5 flex justify-between text-xs text-[#6b7694]">
        <span>{minLabel}</span>
        <span>{maxLabel}</span>
      </div>
    </div>
  );
}

const TRUST: { icon: LucideIcon; label: string }[] = [
  { icon: Zap, label: 'Instant results' },
  { icon: ShieldCheck, label: 'No sign-up needed' },
  { icon: Wallet, label: 'Free to use' },
];

const MORE_CALCS: [string, string][] = [
  ['Loan affordability', '/calculators/affordability'],
  ['Home loan eligibility', '/calculators/home-loan-eligibility'],
  ['Balance transfer', '/calculators/balance-transfer'],
  ['Part-payment', '/calculators/prepayment'],
];

export function HomeCalculators() {
  const [t, setT] = useState(0);
  const lt = LOAN_TYPES[t]!;
  const [amount, setAmount] = useState(lt.amount[2]);
  const [months, setMonths] = useState(lt.months[2]);
  const [rate, setRate] = useState(lt.rate[2]);
  const pick = (k: number) => {
    const n = LOAN_TYPES[k]!;
    setT(k);
    setAmount(n.amount[2]);
    setMonths(n.months[2]);
    setRate(n.rate[2]);
  };

  const r = useMemo(() => {
    const emi = emiOf(amount, rate, months);
    const total = emi * months;
    const shorter = months - 12;
    let insight: string;
    if (shorter >= lt.months[0]) {
      const e2 = emiOf(amount, rate, shorter);
      const saved = total - e2 * shorter;
      insight = `Paying over ${tenure(shorter)} instead would save about ${inr(saved)} in interest, with an EMI of ${inr(e2)}.`;
    } else {
      insight = `Interest is ${Math.round(((total - amount) / total) * 100)}% of what you repay. A longer tenure lowers the EMI but adds interest.`;
    }
    return { emi, total, interest: total - amount, insight };
  }, [amount, rate, months, lt]);

  return (
    <section className="ht-calc relative overflow-hidden py-16 sm:py-20" aria-labelledby="ht-calc">
      <div className="relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="text-center">
          <span className="inline-flex items-center gap-3 text-sm font-semibold text-[#1f5bff]">
            <span className="hidden h-px w-12 bg-[#c9d7f5] sm:block" aria-hidden />
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e8efff] px-3.5 py-1.5">
              <Calculator className="size-4" aria-hidden /> Loan Calculator
            </span>
            <span className="hidden h-px w-12 bg-[#c9d7f5] sm:block" aria-hidden />
          </span>
          <h2 id="ht-calc" className="mt-4 text-3xl font-extrabold !text-[#0a1633] sm:text-5xl">
            Plan Your Loan, <span className="text-[#1f5bff]">Your Way</span>
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-[#4a5675] sm:text-lg">
            Adjust the amount, tenure and interest rate to see your EMI instantly.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 overflow-hidden rounded-[28px] bg-[#fff] shadow-[0_1px_2px_rgb(10_22_51/.05),0_24px_60px_rgb(10_22_51/.1)] ring-1 ring-[#e6ecf6] lg:grid-cols-[1fr_1.05fr]">
          {/* inputs */}
          <div className="p-6 sm:p-8">
            <div
              role="tablist"
              aria-label="Loan type"
              className="grid grid-cols-3 gap-1 rounded-2xl bg-[#f1f5fc] p-1"
            >
              {LOAN_TYPES.map((x, k) => (
                <button
                  key={x.key}
                  role="tab"
                  aria-selected={k === t}
                  onClick={() => pick(k)}
                  className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-xs font-semibold transition sm:text-sm ${
                    k === t
                      ? 'bg-[#fff] text-[#1f5bff] shadow-[0_2px_8px_rgb(10_22_51/.08)]'
                      : 'text-[#4a5675] hover:text-[#0a1633]'
                  }`}
                >
                  <x.icon className="size-4 shrink-0" aria-hidden />
                  {x.label}
                </button>
              ))}
            </div>
            <div className="mt-7 space-y-7">
              <Slider
                label="Loan Amount"
                value={amount}
                display={inr(amount)}
                min={lt.amount[0]}
                max={lt.amount[1]}
                step={lt.amountStep}
                minLabel={lakhs(lt.amount[0])}
                maxLabel={lakhs(lt.amount[1])}
                onChange={setAmount}
              />
              <Slider
                label="Tenure"
                value={months}
                display={tenure(months)}
                min={lt.months[0]}
                max={lt.months[1]}
                step={lt.monthsStep}
                minLabel={tenure(lt.months[0])}
                maxLabel={tenure(lt.months[1])}
                onChange={setMonths}
              />
              <Slider
                label="Interest Rate (p.a.)"
                value={rate}
                display={`${rate.toFixed(1)}%`}
                min={lt.rate[0]}
                max={lt.rate[1]}
                step={0.1}
                minLabel={`${lt.rate[0]}%`}
                maxLabel={`${lt.rate[1]}%`}
                onChange={setRate}
              />
            </div>
            <Link
              to={lt.more}
              className="mt-8 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1f4fc9] px-6 py-4 font-bold text-[#fff] shadow-[0_12px_28px_rgb(31_79_201/.3)] transition hover:bg-[#1a44ad] active:scale-[.99]"
            >
              <Calculator className="size-5" aria-hidden /> Full EMI Breakdown{' '}
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>

          {/* results */}
          <div className="ht-result relative flex flex-col p-6 sm:p-8">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-semibold text-[#1d2a4d]">Your Monthly EMI</p>
                <p className="mt-2 flex items-baseline gap-2" aria-live="polite">
                  <span className="text-4xl font-extrabold text-[#0a1633] sm:text-5xl">
                    {inr(r.emi)}
                  </span>
                  <span className="text-lg text-[#4a5675]">/month</span>
                </p>
              </div>
              <img
                key={lt.img}
                src={lt.img}
                alt={lt.alt}
                width={160}
                height={160}
                loading="lazy"
                className="hidden size-28 shrink-0 object-contain drop-shadow-[0_12px_18px_rgb(10_22_51/.18)] sm:block lg:size-36"
              />
            </div>
            <dl className="mt-6 grid grid-cols-2 divide-x divide-[#dfe6f4] rounded-2xl bg-[#fff]/70 py-4">
              <div className="flex gap-3 px-5">
                <CalendarDays className="mt-0.5 size-5 shrink-0 text-[#1f5bff]" aria-hidden />
                <div>
                  <dt className="text-sm text-[#4a5675]">Total Interest</dt>
                  <dd className="mt-0.5 text-lg font-extrabold text-[#0a1633]">
                    {inr(r.interest)}
                  </dd>
                </div>
              </div>
              <div className="flex gap-3 px-5">
                <Coins className="mt-0.5 size-5 shrink-0 text-[#1f5bff]" aria-hidden />
                <div>
                  <dt className="text-sm text-[#4a5675]">Total Amount</dt>
                  <dd className="mt-0.5 text-lg font-extrabold text-[#0a1633]">{inr(r.total)}</dd>
                </div>
              </div>
            </dl>
            <div className="mt-5 flex gap-3 rounded-2xl bg-[#e8efff] p-5">
              <Lightbulb className="mt-0.5 size-5 shrink-0 text-[#1f5bff]" aria-hidden />
              <div>
                <p className="font-bold text-[#1f4fc9]">Quick Insight</p>
                <p className="mt-1 text-sm leading-relaxed text-[#2c3757]">{r.insight}</p>
              </div>
            </div>
            <ul className="mt-auto grid grid-cols-3 divide-x divide-[#dfe6f4] pt-6 text-xs text-[#2c3757] sm:text-sm">
              {TRUST.map((x) => (
                <li
                  key={x.label}
                  className="flex flex-col items-center gap-1.5 px-2 text-center sm:flex-row sm:justify-center sm:text-left"
                >
                  <x.icon className="size-5 shrink-0 text-[#1f5bff]" aria-hidden />
                  {x.label}
                </li>
              ))}
            </ul>
            <p className="mt-4 text-center text-xs text-[#6b7694]">
              Illustrative estimate. The lender sets your actual rate, fees and EMI.
            </p>
          </div>
        </div>

        <p className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm">
          <span className="font-semibold text-[#4a5675]">More calculators:</span>
          {MORE_CALCS.map(([l, to]) => (
            <Link key={to} to={to} className="font-semibold text-[#1f5bff] hover:underline">
              {l}
            </Link>
          ))}
          <Link
            to="/calculators"
            className="inline-flex items-center gap-1 font-bold text-[#0a1633] hover:underline"
          >
            View all <ArrowRight className="size-4" aria-hidden />
          </Link>
        </p>
      </div>
    </section>
  );
}

const STEPS: { icon: LucideIcon; title: string; text: string; to: string }[] = [
  {
    icon: Search,
    title: 'Discover',
    text: 'Browse loan and insurance categories, or search by product, and narrow down by city, amount or tenure.',
    to: '/loans',
  },
  {
    icon: GitCompareArrows,
    title: 'Compare',
    text: 'Put similar products side by side on interest rate, fees and tenure, using details the providers supply.',
    to: '/compare',
  },
  {
    icon: ClipboardList,
    title: 'Check Eligibility',
    text: 'Answer a few questions to see which lenders you may qualify with, before you apply anywhere.',
    to: '/check-eligibility',
  },
  {
    icon: Send,
    title: 'Enquire',
    text: 'Send one enquiry to the provider you choose. They confirm eligibility, final terms and disbursal.',
    to: '/loans',
  },
];

/** Photos in /public/how (Unsplash License: free for commercial use, no attribution required). */
export function HomeHowItWorks() {
  return (
    <section className="bg-[#f3f6fb] py-16 sm:py-20" aria-labelledby="ht-how">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[1fr_1fr] lg:gap-12">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-[#0a1633] px-4 py-1.5 text-xs font-semibold uppercase tracking-[.22em] text-[#1d2a4d]">
              <span className="size-2 rounded-full bg-[#1fd39a]" aria-hidden /> How it works
            </span>
            <h2
              id="ht-how"
              className="mt-5 text-3xl font-extrabold leading-tight !text-[#0a1633] sm:text-5xl"
            >
              From Search to Loan Enquiry in 4 Simple Steps
            </h2>
            <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-[#4a5675]">
              Fincaploan helps you find and compare loans and insurance from verified banks and
              NBFCs, check your eligibility, and enquire with the provider you choose. Free to use,
              with no obligation to apply.
            </p>
          </div>
          <div className="hw-panel relative aspect-[2.1] w-full overflow-hidden rounded-2xl shadow-[0_18px_40px_rgb(10_22_51/.16)]">
            <span className="hw-ring absolute -right-16 -top-20 size-72 rounded-full" aria-hidden />
            <span className="hw-ring absolute -bottom-24 left-6 size-56 rounded-full" aria-hidden />
            <img
              src="/how/couple.png"
              alt="Couple celebrating after finding the right loan on a laptop"
              width={1345}
              height={970}
              loading="lazy"
              decoding="async"
              className="absolute bottom-0 left-1/2 h-[96%] w-auto max-w-none -translate-x-1/2 object-contain drop-shadow-[0_16px_28px_rgb(2_8_30/.35)]"
            />
          </div>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-8 lg:mt-12 lg:grid-cols-[0.55fr_2fr] lg:gap-10">
          <img
            src="/how/side.jpg"
            alt="Couple comparing loan options on a phone"
            width={640}
            height={820}
            loading="lazy"
            decoding="async"
            className="hidden h-full w-full rounded-2xl object-cover shadow-[0_18px_40px_rgb(10_22_51/.12)] lg:block"
          />
          <ol className="grid grid-cols-1 gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4 lg:gap-y-0">
            {STEPS.map((s, i) => (
              <li
                key={s.title}
                className="hw-step relative flex flex-col"
                style={{ ['--i' as string]: i }}
              >
                <span className="grid size-14 place-items-center rounded-2xl bg-[#e3ecfd] text-[#1f5bff]">
                  <s.icon className="size-7" strokeWidth={1.7} aria-hidden />
                </span>
                <h3 className="mt-4 text-xl font-extrabold !text-[#0a1633] sm:text-2xl lg:whitespace-nowrap lg:text-[1.35rem]">
                  {s.title}
                </h3>
                {/* timeline: the fill flows from step 1 to step 4 in turn, lighting each marker as it arrives */}
                <span className="hw-track relative my-6 block h-[3px] bg-[#dbe3f2]" aria-hidden>
                  <span className="hw-fill absolute inset-y-0 left-0 bg-[#1f5bff]" />
                  <span className="hw-dot absolute -top-[7px] left-0 size-[17px] rounded-full border-[3px] border-[#fff] bg-[#0a1633]" />
                </span>
                <p className="text-[15px] leading-relaxed text-[#4a5675]">{s.text}</p>
                <Link
                  to={s.to}
                  className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-[#1f5bff] hover:underline"
                >
                  {s.title === 'Enquire' ? 'Start now' : s.title}{' '}
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

interface Reason {
  icon: LucideIcon;
  title: string;
  text: string;
  tone: string;
  ink: string;
  /** Left-panel content shown when this card is selected. */
  detail: {
    heading: string;
    body: string;
    points: [string, string, string];
    cta: { label: string; to: string };
  };
}

const OVERVIEW = {
  heading: 'Compare Loans and Insurance with Confidence',
  body: 'Clear, provider-supplied information so you can choose the right loan or policy for you, without pressure.',
  points: [
    'Transparent rates and fees',
    'Compare side by side',
    'Apply only when you are ready',
  ] as [string, string, string],
  cta: { label: 'About Fincaploan', to: '/about' },
};

const REASONS: Reason[] = [
  {
    icon: BadgeCheck,
    title: 'Provider-supplied details',
    text: 'Rates and fees are shown as the provider supplied them, with the source and the date last verified.',
    tone: '#e3ecfd',
    ink: '#1f5bff',
    detail: {
      heading: 'Figures Straight from the Provider',
      body: 'Every interest rate, processing fee and tenure on Fincaploan comes from the bank, NBFC or insurer itself, so you see what they actually offer.',
      points: [
        'Source shown for each figure',
        'Date each detail was last verified',
        'No numbers edited or estimated by us',
      ],
      cta: { label: 'See indicative rates', to: '/rates' },
    },
  },
  {
    icon: ListOrdered,
    title: 'No hidden ranking',
    text: 'Products appear in editorial order or the order you choose. Nothing is labelled “best”.',
    tone: '#dcf3e7',
    ink: '#11865a',
    detail: {
      heading: 'You Decide What Comes First',
      body: 'We never rank lenders as “best” or push a product up the list. Sort and filter by what matters to you: rate, fees, tenure or amount.',
      points: [
        'No paid “top pick” badges',
        'Sort by rate, fee or tenure',
        'Editorial order is clearly labelled',
      ],
      cta: { label: 'Browse all loans', to: '/loans' },
    },
  },
  {
    icon: Eye,
    title: 'Honest gaps',
    text: 'If a provider has not supplied a detail, we show “Not supplied” instead of guessing.',
    tone: '#fde6d2',
    ink: '#c25a12',
    detail: {
      heading: 'Missing Details Stay Visible',
      body: 'When a provider has not shared a figure, we say “Not supplied” rather than filling in a guess or showing zero, so you know exactly what to ask.',
      points: [
        '“Not supplied”, never zero',
        'No assumed fees or rates',
        'Ask the provider before you commit',
      ],
      cta: { label: 'Compare products', to: '/compare' },
    },
  },
  {
    icon: Wallet,
    title: 'Free to compare',
    text: 'Browse categories, use the calculators and compare products at no cost.',
    tone: '#fbf0c4',
    ink: '#9a6a00',
    detail: {
      heading: 'Free for You, Every Step',
      body: 'Browsing categories, using our EMI and eligibility calculators and comparing products costs you nothing, with no sign-up needed.',
      points: [
        'No charge to compare or calculate',
        'No sign-up to browse',
        'No obligation to apply',
      ],
      cta: { label: 'Try the calculators', to: '/calculators' },
    },
  },
  {
    icon: Send,
    title: 'One enquiry, your choice',
    text: 'Send a single enquiry to the provider you pick. They decide on eligibility and final terms.',
    tone: '#e7defc',
    ink: '#6a3fd8',
    detail: {
      heading: 'One Enquiry, Only Where You Choose',
      body: 'Pick the provider you like and send one enquiry. Your details go only to them, and they confirm your eligibility and final terms.',
      points: [
        'Your enquiry goes to one provider',
        'No spam calls from many lenders',
        'The provider confirms final terms',
      ],
      cta: { label: 'Check eligibility', to: '/check-eligibility' },
    },
  },
  {
    icon: Lock,
    title: 'Your data, your consent',
    text: 'Your details are encrypted and shared with a provider only when you choose to enquire.',
    tone: '#fbdde4',
    ink: '#c2335a',
    detail: {
      heading: 'Your Data Stays in Your Control',
      body: 'Your personal details are encrypted and shared with a provider only after you consent. You can withdraw that consent at any time.',
      points: [
        'Encrypted personal details',
        'Shared only with your consent',
        'Withdraw consent whenever you like',
      ],
      cta: { label: 'Read our privacy policy', to: '/privacy-policy' },
    },
  },
];

export function HomeWhy() {
  const [sel, setSel] = useState<number | null>(null);
  const r = sel === null ? null : REASONS[sel]!;
  const d = r ? r.detail : OVERVIEW;
  return (
    <section className="bg-[#f3f6fb] py-16 sm:py-20" aria-labelledby="ht-why">
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-10 px-4 sm:px-6 lg:grid-cols-[0.85fr_1.4fr] lg:gap-14 lg:px-8">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <span className="text-xs font-bold uppercase tracking-[.18em] text-[#1f5bff]">
            Why Fincaploan
          </span>
          {/* the section heading stays fixed for search engines and screen readers; the visible one below swaps */}
          <h2 id="ht-why" className="sr-only">
            Why Fincaploan: Compare Loans and Insurance with Confidence
          </h2>
          {/* keyed so the panel re-animates on every change */}
          <div key={sel ?? 'overview'} className="wy-swap" aria-live="polite">
            {r && (
              <span
                className="mt-4 grid size-14 place-items-center rounded-2xl"
                style={{ background: r.tone, color: r.ink }}
                aria-hidden
              >
                <r.icon className="size-7" />
              </span>
            )}
            <p
              className="mt-3 font-display text-3xl font-extrabold leading-tight tracking-tight text-[#0a1633] sm:text-4xl"
              aria-hidden={!r}
            >
              {d.heading}
            </p>
            <p className="mt-4 text-lg leading-relaxed text-[#4a5675]">{d.body}</p>
            <ul className="mt-6 space-y-3">
              {d.points.map((t) => (
                <li key={t} className="flex items-center gap-3 font-semibold text-[#1d2a4d]">
                  <span
                    className="grid size-6 shrink-0 place-items-center rounded-full text-[#fff]"
                    style={{ background: r ? r.ink : '#1fd39a' }}
                  >
                    <Check className="size-4" strokeWidth={3} aria-hidden />
                  </span>
                  {t}
                </li>
              ))}
            </ul>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <Link
                to={d.cta.to}
                className="inline-flex items-center gap-2 rounded-full bg-[#0a1633] px-7 py-3.5 font-bold text-[#fff] transition hover:-translate-y-0.5 hover:bg-[#1a2a55]"
              >
                {d.cta.label} <ArrowRight className="size-4" aria-hidden />
              </Link>
              {r && (
                <button
                  type="button"
                  onClick={() => setSel(null)}
                  className="text-sm font-semibold text-[#4a5675] underline-offset-4 hover:text-[#0a1633] hover:underline"
                >
                  Back to overview
                </button>
              )}
            </div>
          </div>
        </div>
        <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          {REASONS.map((x, i) => {
            const on = sel === i;
            return (
              <li key={x.title} className={i % 2 ? 'sm:translate-y-8' : ''}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setSel(on ? null : i)}
                  className={`group block h-full w-full rounded-3xl bg-[#fff] p-6 text-left transition hover:-translate-y-1 hover:shadow-[0_18px_40px_rgb(10_22_51/.1)] sm:p-7 ${
                    on
                      ? 'shadow-[0_18px_40px_rgb(10_22_51/.12)] ring-2'
                      : 'shadow-[0_1px_2px_rgb(10_22_51/.04)] ring-1 ring-[#e6ecf6]'
                  }`}
                  style={on ? { ['--tw-ring-color' as string]: x.ink } : undefined}
                >
                  <span
                    className="grid size-14 place-items-center rounded-2xl"
                    style={{ background: x.tone, color: x.ink }}
                  >
                    <x.icon className="size-7" aria-hidden />
                  </span>
                  <h3 className="mt-5 text-lg font-extrabold !text-[#0a1633]">{x.title}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-[#5a6788]">{x.text}</p>
                  <span
                    className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold"
                    style={{ color: x.ink }}
                  >
                    {on ? 'Showing details' : 'Learn more'}{' '}
                    <ArrowRight className="size-4" aria-hidden />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/** Default questions, used until FAQs are published in the CMS. Answers restate how the site already works. */
const DEFAULT_FAQS: { q: string; a: string }[] = [
  {
    q: 'Is Fincaploan a lender?',
    a: 'No. Fincaploan is a comparison platform. We list loans and insurance from verified banks, NBFCs and insurers, and the provider you choose decides on your eligibility, rate and final terms.',
  },
  {
    q: 'Does it cost anything to compare loans?',
    a: 'No. Browsing categories, comparing products and using our EMI, eligibility and other calculators is free, and you do not need to sign up to do it.',
  },
  {
    q: 'Will checking eligibility affect my credit score?',
    a: 'Answering our eligibility questions only gives an indicative view of the lenders you may qualify with. A lender may run its own credit check if you choose to apply with them.',
  },
  {
    q: 'Are the interest rates shown final?',
    a: 'Rates are provider-supplied and indicative, not an offer. The lender sets your actual rate, fees and EMI based on your profile, income and credit history.',
  },
  {
    q: 'Who receives my details when I enquire?',
    a: 'Only the provider you choose. Your details are encrypted and shared with that provider only after you consent, and you can withdraw consent at any time.',
  },
  {
    q: 'What documents do I need for a personal loan?',
    a: 'Most lenders ask for identity and address proof (such as PAN and Aadhaar), recent salary slips or income proof, and bank statements. Each lender lists its exact requirements on the product page.',
  },
];
const FAQ_ICONS: LucideIcon[] = [Landmark, Wallet, BadgeCheck, Percent, ShieldCheck, FileText];

/** Floating "notification" cards around the photo (illustrative, generic copy, no offers or figures). */
const NOTES: { from: string; text: string; cls: string }[] = [
  {
    from: 'Eligibility check',
    text: 'You may qualify with 3 lenders. See your matches.',
    cls: 'left-0 top-[14%]',
  },
  {
    from: 'EMI calculator',
    text: 'Your estimated EMI is ready. Compare tenures to lower it.',
    cls: 'right-0 top-[8%]',
  },
  {
    from: 'Compare',
    text: '2 personal loans added. View the side-by-side comparison.',
    cls: 'bottom-[10%] left-[2%]',
  },
  {
    from: 'Enquiry',
    text: 'Your enquiry was sent to the provider you chose.',
    cls: 'bottom-[2%] right-[2%]',
  },
];

export function HomeFaq({ items }: { items?: { q: string; a: string }[] }) {
  const list = items && items.length ? items.slice(0, 6) : DEFAULT_FAQS;
  const [open, setOpen] = useState<number | null>(0);
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: list.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };
  return (
    <section
      className="fq-section relative overflow-hidden py-16 sm:py-20"
      aria-labelledby="fq-title"
    >
      <Helmet>
        <script type="application/ld+json">{toJsonLd(jsonLd)}</script>
      </Helmet>
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 items-end gap-5 lg:grid-cols-2 lg:gap-16">
          <h2
            id="fq-title"
            className="text-3xl font-extrabold leading-tight !text-[#0a1633] sm:text-5xl"
          >
            Everything You Need to Know Before You Borrow
          </h2>
          <p className="text-lg leading-relaxed text-[#4a5675]">
            Quick answers about comparing loans, eligibility checks, interest rates, documents and
            how your data is used on Fincaploan.
          </p>
        </div>

        <div className="mt-12 grid grid-cols-1 items-center gap-10 lg:grid-cols-[1fr_1.15fr] lg:gap-14">
          {/* visual */}
          <div className="relative mx-auto aspect-[1.05] w-full max-w-[560px]" aria-hidden>
            <span className="absolute inset-[8%] rounded-full bg-gradient-to-b from-[#e3ecfd] to-[#f3f6fb]" />
            <img
              src="/offers/instant-loan.png"
              alt=""
              loading="lazy"
              className="absolute bottom-0 left-1/2 h-[92%] w-auto max-w-none -translate-x-1/2 object-contain drop-shadow-[0_20px_30px_rgb(10_22_51/.18)]"
            />
            <span className="absolute right-[14%] top-[46%] grid size-16 place-items-center rounded-full bg-[#1f5bff] text-[#fff] shadow-[0_12px_30px_rgb(31_91_255/.4)] sm:size-20">
              <MessageCircleQuestion className="size-8 sm:size-9" />
            </span>
            {NOTES.map((n, i) => (
              <div
                key={n.from}
                className={`fq-note absolute hidden w-[44%] max-w-[220px] rounded-2xl bg-[#fff] p-3.5 shadow-[0_14px_34px_rgb(10_22_51/.14)] sm:block ${n.cls}`}
                style={{ animationDelay: `${i * 0.6}s` }}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#6b7694]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="grid size-5 place-items-center rounded-md bg-[#1fd39a] text-[#fff]">
                      <Check className="size-3" strokeWidth={3} />
                    </span>
                    {n.from}
                  </span>
                  NOW
                </div>
                <p className="mt-2 text-[12.5px] leading-snug text-[#1d2a4d]">{n.text}</p>
              </div>
            ))}
          </div>

          {/* accordion */}
          <div>
            <ul className="space-y-4">
              {list.map((f, i) => {
                const on = open === i;
                const Icon = FAQ_ICONS[i % FAQ_ICONS.length]!;
                return (
                  <li
                    key={f.q}
                    className={`rounded-2xl bg-[#fff] ring-1 transition ${on ? 'shadow-[0_14px_34px_rgb(10_22_51/.1)] ring-[#c9d7f5]' : 'ring-[#e6ecf6] hover:ring-[#c9d7f5]'}`}
                  >
                    <h3 className="m-0">
                      <button
                        type="button"
                        id={`fq-q-${i}`}
                        aria-expanded={on}
                        aria-controls={`fq-a-${i}`}
                        onClick={() => setOpen(on ? null : i)}
                        className="flex w-full items-center gap-4 px-5 py-5 text-left sm:px-6"
                      >
                        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#e8efff] text-[#1f5bff]">
                          <Icon className="size-5" aria-hidden />
                        </span>
                        <span className="flex-1 text-[17px] font-semibold text-[#0a1633] sm:text-lg">
                          {f.q}
                        </span>
                        {on ? (
                          <Minus className="size-6 shrink-0 text-[#1f5bff]" aria-hidden />
                        ) : (
                          <Plus className="size-6 shrink-0 text-[#1f5bff]" aria-hidden />
                        )}
                      </button>
                    </h3>
                    <div
                      id={`fq-a-${i}`}
                      role="region"
                      aria-labelledby={`fq-q-${i}`}
                      className={`grid transition-[grid-template-rows] duration-300 ease-out ${on ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
                    >
                      <div className="overflow-hidden">
                        <p className="px-5 pb-5 pl-[4.75rem] text-[15px] leading-relaxed text-[#4a5675] sm:px-6 sm:pl-[5rem]">
                          {f.a}
                        </p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <Link
              to="/faqs"
              className="mt-6 inline-flex items-center gap-1.5 text-sm font-bold text-[#1f5bff] hover:underline"
            >
              View all FAQs <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
