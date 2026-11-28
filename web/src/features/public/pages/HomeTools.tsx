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
  PiggyBank,
  Repeat,
  Search,
  Send,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const lakhs = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(n % 1e7 ? 2 : 0)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(n % 1e5 ? 1 : 0)} L` : inr(n);

function Slider({
  label,
  value,
  display,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onChange: (n: number) => void;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  const id = `emi-${label.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-[#4a5675]">
          {label}
        </label>
        <span className="rounded-lg bg-[#eef3ff] px-2.5 py-1 text-sm font-bold text-[#1f5bff]">{display}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="ht-range mt-3 w-full"
        style={{ background: `linear-gradient(90deg, #1f5bff ${pct}%, #dfe6f4 ${pct}%)` }}
      />
    </div>
  );
}

/** Live EMI estimate: standard reducing-balance formula, labelled illustrative. */
function QuickEmi() {
  const [amount, setAmount] = useState(500000);
  const [rate, setRate] = useState(11);
  const [months, setMonths] = useState(36);
  const { emi, interest, total, share } = useMemo(() => {
    const r = rate / 1200;
    const e = r === 0 ? amount / months : (amount * r * (1 + r) ** months) / ((1 + r) ** months - 1);
    const t = e * months;
    return { emi: e, total: t, interest: t - amount, share: (t - amount) / t };
  }, [amount, rate, months]);
  const C = 2 * Math.PI * 42;
  return (
    <div className="rounded-[28px] bg-[#fff] p-6 shadow-[0_1px_2px_rgb(10_22_51/.05),0_20px_50px_rgb(10_22_51/.1)] sm:p-8">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-extrabold !text-[#0a1633]">Quick EMI check</h3>
        <span className="rounded-full bg-[#fff4e8] px-3 py-1 text-xs font-bold text-[#c25a12]">Illustrative</span>
      </div>
      <div className="mt-6 space-y-6">
        <Slider label="Loan amount" value={amount} display={lakhs(amount)} min={50000} max={5000000} step={10000} onChange={setAmount} />
        <Slider label="Interest rate (p.a.)" value={rate} display={`${rate.toFixed(1)}%`} min={7} max={24} step={0.1} onChange={setRate} />
        <Slider label="Tenure" value={months} display={`${months} months`} min={6} max={84} step={6} onChange={setMonths} />
      </div>
      <div className="mt-7 flex items-center gap-6 rounded-2xl bg-[#f5f8fe] p-5">
        <svg viewBox="0 0 100 100" className="size-24 shrink-0 -rotate-90" aria-hidden>
          <circle cx="50" cy="50" r="42" fill="none" stroke="#1f5bff" strokeWidth="14" />
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            stroke="#ffb547"
            strokeWidth="14"
            strokeDasharray={`${C * share} ${C}`}
          />
        </svg>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-[#4a5675]">Monthly EMI</p>
          <p className="text-3xl font-extrabold text-[#0a1633]" aria-live="polite">
            {inr(emi)}
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-[#4a5675]">
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-[#1f5bff]" aria-hidden />
              <dt>Principal</dt>
            </div>
            <dd className="text-right font-semibold text-[#1d2a4d]">{inr(amount)}</dd>
            <div className="flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-[#ffb547]" aria-hidden />
              <dt>Interest</dt>
            </div>
            <dd className="text-right font-semibold text-[#1d2a4d]">{inr(interest)}</dd>
            <dt className="font-semibold">Total payable</dt>
            <dd className="text-right font-bold text-[#0a1633]">{inr(total)}</dd>
          </dl>
        </div>
      </div>
      <Link
        to="/calculators/emi"
        className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#1f5bff] px-6 py-3.5 font-bold text-white shadow-[0_10px_26px_rgb(31_91_255/.3)] transition hover:bg-[#1a4fe0] active:scale-[.98]"
      >
        Open full EMI calculator <ArrowRight className="size-4" aria-hidden />
      </Link>
      <p className="mt-3 text-center text-xs text-[#6b7694]">
        Estimate only. The lender sets your actual rate, fees and EMI.
      </p>
    </div>
  );
}

const CALCS: { title: string; text: string; to: string; icon: LucideIcon; tone: string; ink: string }[] = [
  { title: 'EMI Calculator', text: 'Monthly instalment, total interest and payable.', to: '/calculators/emi', icon: Calculator, tone: '#e3ecfd', ink: '#1f5bff' },
  { title: 'Loan Affordability', text: 'The EMI and loan size that fit your income.', to: '/calculators/affordability', icon: Wallet, tone: '#dcf3e7', ink: '#11865a' },
  { title: 'Home Loan Eligibility', text: 'An indicative amount from income and age.', to: '/calculators/home-loan-eligibility', icon: Home, tone: '#fde6d2', ink: '#c25a12' },
  { title: 'Balance Transfer', text: 'See if moving to a lower rate saves money.', to: '/calculators/balance-transfer', icon: Repeat, tone: '#e7defc', ink: '#6a3fd8' },
  { title: 'Part-payment', text: 'Interest saved by paying extra towards a loan.', to: '/calculators/prepayment', icon: PiggyBank, tone: '#fbf0c4', ink: '#9a6a00' },
  { title: 'Term Cover Estimate', text: 'How much life cover your family may need.', to: '/calculators/term-cover', icon: ShieldCheck, tone: '#fbdde4', ink: '#c2335a' },
];

export function HomeCalculators() {
  return (
    <section className="bg-[#f3f6fb] py-16 sm:py-20" aria-labelledby="ht-calc">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <span className="text-xs font-bold uppercase tracking-[.18em] text-[#1f5bff]">Free tools</span>
          <h2 id="ht-calc" className="mt-2 text-3xl font-extrabold !text-[#0a1633] sm:text-4xl">
            Plan Your Loan with Free Calculators
          </h2>
          <p className="mt-3 text-[#4a5675]">
            Work out your EMI, how much you can borrow and what you could save, before you apply.
          </p>
        </div>
        <div className="mt-10 grid grid-cols-1 gap-8 lg:grid-cols-[1.05fr_1fr] lg:items-start">
          <QuickEmi />
          <div>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {CALCS.map((c) => (
                <li key={c.to}>
                  <Link
                    to={c.to}
                    className="group flex h-full items-start gap-4 rounded-2xl bg-[#fff] p-5 shadow-[0_1px_2px_rgb(10_22_51/.04)] ring-1 ring-[#e6ecf6] transition hover:-translate-y-0.5 hover:shadow-[0_14px_30px_rgb(10_22_51/.1)] hover:ring-[#c9d7f5]"
                  >
                    <span className="grid size-12 shrink-0 place-items-center rounded-xl" style={{ background: c.tone, color: c.ink }}>
                      <c.icon className="size-6" aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block font-bold text-[#0a1633] group-hover:text-[#1f5bff]">{c.title}</span>
                      <span className="mt-1 block text-sm leading-snug text-[#5a6788]">{c.text}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <Link to="/calculators" className="mt-5 inline-flex items-center gap-1.5 text-sm font-bold text-[#1f5bff] hover:underline">
              View all calculators <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

const STEPS: { icon: LucideIcon; title: string; text: string; tone: string; ink: string }[] = [
  {
    icon: Search,
    title: 'Discover',
    text: 'Browse loan and insurance categories, or search by product, and narrow down by city or amount.',
    tone: '#e3ecfd',
    ink: '#1f5bff',
  },
  {
    icon: GitCompareArrows,
    title: 'Compare',
    text: 'Put similar products side by side on rate, fees and tenure, using details the providers supply.',
    tone: '#dcf3e7',
    ink: '#11865a',
  },
  {
    icon: ClipboardList,
    title: 'Enquire',
    text: 'Send one enquiry to the provider you choose. They decide on eligibility and final terms.',
    tone: '#fde6d2',
    ink: '#c25a12',
  },
];

export function HomeHowItWorks() {
  return (
    <section className="bg-[#fff] py-16 sm:py-20" aria-labelledby="ht-how">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl text-center">
          <span className="text-xs font-bold uppercase tracking-[.18em] text-[#1f5bff]">How it works</span>
          <h2 id="ht-how" className="mt-2 text-3xl font-extrabold !text-[#0a1633] sm:text-4xl">
            Find the Right Loan in 3 Simple Steps
          </h2>
          <p className="mt-3 text-[#4a5675]">Free to use, with no obligation to apply.</p>
        </div>
        <ol className="relative mt-14 grid grid-cols-1 gap-10 md:grid-cols-3 md:gap-8">
          {/* connector: horizontal on desktop, vertical on mobile */}
          <span
            className="pointer-events-none absolute left-[16.6%] right-[16.6%] top-10 hidden border-t-2 border-dashed border-[#c9d7f5] md:block"
            aria-hidden
          />
          <span
            className="pointer-events-none absolute bottom-10 left-10 top-10 border-l-2 border-dashed border-[#c9d7f5] md:hidden"
            aria-hidden
          />
          {STEPS.map((s, i) => (
            <li key={s.title} className="relative flex gap-5 md:flex-col md:items-center md:text-center">
              <span className="relative grid size-20 shrink-0 place-items-center rounded-full bg-[#fff] shadow-[0_12px_30px_rgb(10_22_51/.12)] ring-8 ring-white">
                <span className="grid size-16 place-items-center rounded-full" style={{ background: s.tone, color: s.ink }}>
                  <s.icon className="size-7" aria-hidden />
                </span>
                <span className="absolute -right-1 -top-1 grid size-7 place-items-center rounded-full bg-[#1f5bff] text-xs font-extrabold text-white ring-4 ring-white">
                  {i + 1}
                </span>
              </span>
              <div className="pt-2 md:pt-6">
                <h3 className="text-xl font-extrabold !text-[#0a1633]">{s.title}</h3>
                <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-[#5a6788]">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-14 flex flex-wrap items-center justify-center gap-4">
          <Link
            to="/loans"
            className="inline-flex items-center gap-2 rounded-full bg-[#1f5bff] px-8 py-3.5 font-bold text-white shadow-[0_10px_26px_rgb(31_91_255/.3)] transition hover:-translate-y-0.5 hover:bg-[#1a4fe0]"
          >
            Start comparing <ArrowRight className="size-4" aria-hidden />
          </Link>
          <Link
            to="/check-eligibility"
            className="inline-flex items-center gap-2 rounded-full border-2 border-[#1f5bff] px-7 py-3 font-bold text-[#0a1633] transition hover:bg-[#eef3ff]"
          >
            Check eligibility
          </Link>
        </div>
      </div>
    </section>
  );
}

const REASONS: { icon: LucideIcon; title: string; text: string; tone: string; ink: string }[] = [
  {
    icon: BadgeCheck,
    title: 'Provider-supplied details',
    text: 'Rates and fees are shown as the provider supplied them, with the source and the date last verified.',
    tone: '#e3ecfd',
    ink: '#1f5bff',
  },
  {
    icon: ListOrdered,
    title: 'No hidden ranking',
    text: 'Products appear in editorial order or the order you choose. Nothing is labelled “best”.',
    tone: '#dcf3e7',
    ink: '#11865a',
  },
  {
    icon: Eye,
    title: 'Honest gaps',
    text: 'If a provider has not supplied a detail, we show “Not supplied” instead of guessing.',
    tone: '#fde6d2',
    ink: '#c25a12',
  },
  {
    icon: Wallet,
    title: 'Free to compare',
    text: 'Browse categories, use the calculators and compare products at no cost.',
    tone: '#fbf0c4',
    ink: '#9a6a00',
  },
  {
    icon: Send,
    title: 'One enquiry, your choice',
    text: 'Send a single enquiry to the provider you pick. They decide on eligibility and final terms.',
    tone: '#e7defc',
    ink: '#6a3fd8',
  },
  {
    icon: Lock,
    title: 'Your data, your consent',
    text: 'Your details are encrypted and shared with a provider only when you choose to enquire.',
    tone: '#fbdde4',
    ink: '#c2335a',
  },
];

export function HomeWhy() {
  return (
    <section className="bg-[#f3f6fb] py-16 sm:py-20" aria-labelledby="ht-why">
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-10 px-4 sm:px-6 lg:grid-cols-[0.85fr_1.4fr] lg:gap-14 lg:px-8">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <span className="text-xs font-bold uppercase tracking-[.18em] text-[#1f5bff]">Why Fincaploan</span>
          <h2 id="ht-why" className="mt-2 text-3xl font-extrabold leading-tight !text-[#0a1633] sm:text-4xl">
            Compare Loans and Insurance with Confidence
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-[#4a5675]">
            Clear, provider-supplied information so you can choose the right loan or policy for you, without pressure.
          </p>
          <ul className="mt-6 space-y-3">
            {['Transparent rates and fees', 'Compare side by side', 'Apply only when you are ready'].map((t) => (
              <li key={t} className="flex items-center gap-3 font-semibold text-[#1d2a4d]">
                <span className="grid size-6 place-items-center rounded-full bg-[#1fd39a] text-[#fff]">
                  <Check className="size-4" strokeWidth={3} aria-hidden />
                </span>
                {t}
              </li>
            ))}
          </ul>
          <Link
            to="/about"
            className="mt-8 inline-flex items-center gap-2 rounded-full bg-[#0a1633] px-7 py-3.5 font-bold text-[#fff] transition hover:-translate-y-0.5 hover:bg-[#1a2a55]"
          >
            About Fincaploan <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <ul className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          {REASONS.map((r, i) => (
            <li
              key={r.title}
              className={`group rounded-3xl bg-[#fff] p-6 shadow-[0_1px_2px_rgb(10_22_51/.04)] ring-1 ring-[#e6ecf6] transition hover:-translate-y-1 hover:shadow-[0_18px_40px_rgb(10_22_51/.1)] sm:p-7 ${i % 2 ? 'sm:translate-y-8 sm:hover:translate-y-7' : ''}`}
            >
              <span className="grid size-14 place-items-center rounded-2xl" style={{ background: r.tone, color: r.ink }}>
                <r.icon className="size-7" aria-hidden />
              </span>
              <h3 className="mt-5 text-lg font-extrabold !text-[#0a1633]">{r.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#5a6788]">{r.text}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
