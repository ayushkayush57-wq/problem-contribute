import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

interface Offer {
  title: string;
  text: string;
  cta: { label: string; to: string };
  more?: { label: string; to: string };
  /** File in /public/offers. */
  img: string;
  alt: string;
  /** Image has a white background: blend it into the card colour. */
  blend?: boolean;
}

interface Tab {
  key: string;
  label: string;
  offers: Offer[];
}

/** Every link is an existing route. No offers, rates or rankings are claimed: the copy sells the benefit only. */
const TABS: Tab[] = [
  {
    key: 'trending',
    label: 'Trending',
    offers: [
      {
        title: 'Instant Personal Loan, Fully Online',
        text: 'Compare instant personal loans from verified banks and NBFCs, and check your eligibility in minutes.',
        cta: { label: 'Check Eligibility', to: '/check-eligibility' },
        more: { label: 'Know More', to: '/loans/personal_loan' },
        img: 'instant-loan.png',
        alt: 'Happy man holding cash from an instant personal loan',
      },
      {
        title: 'Your Dream Home, Within Reach',
        text: 'Compare home loan interest rates and tenures from leading lenders, and see how much you can borrow.',
        cta: { label: 'Compare Home Loans', to: '/loans/home_loan' },
        more: { label: 'Check Eligibility', to: '/calculators/home-loan-eligibility' },
        img: 'home-loan.png',
        alt: 'Model house on a stack of money',
      },
      {
        title: 'Know Your EMI Before You Apply',
        text: 'Use our free EMI calculator to see your monthly instalment, total interest and repayment schedule.',
        cta: { label: 'Calculate EMI', to: '/calculators/emi' },
        more: { label: 'All Calculators', to: '/calculators' },
        img: 'emi-calculator.png',
        alt: 'Calculator with coins for working out loan EMI',
      },
    ],
  },
  {
    key: 'personal',
    label: 'Personal Loans',
    offers: [
      {
        title: 'Wedding Loan for Your Big Day',
        text: 'Cover the venue, jewellery and celebrations with a personal loan you repay in easy EMIs.',
        cta: { label: 'Explore Wedding Loans', to: '/loans/personal_loan' },
        img: 'wedding-loan.png',
        alt: 'Piggy bank with wedding rings',
      },
      {
        title: 'Travel Loan for Your Next Holiday',
        text: 'Pay for flights, stays and holiday packages in India or abroad, and travel now.',
        cta: { label: 'Explore Travel Loans', to: '/loans/personal_loan' },
        img: 'travel-loan.png',
        alt: 'Suitcases packed for a holiday',
      },
      {
        title: 'Medical Emergency Loan',
        text: 'Get quick funds for hospital bills, surgery and treatment when your family needs them most.',
        cta: { label: 'Get Funds Now', to: '/loans/personal_loan' },
        more: { label: 'Check Eligibility', to: '/check-eligibility' },
        img: 'medical-loan.png',
        alt: 'Stethoscope with money for medical expenses',
      },
    ],
  },
  {
    key: 'home',
    label: 'Home Loans',
    offers: [
      {
        title: 'Home Loan Balance Transfer',
        text: 'See if moving your home loan to a lower interest rate could reduce your EMI or total interest.',
        cta: { label: 'Check Savings', to: '/calculators/balance-transfer' },
        img: 'balance-transfer.png',
        alt: 'Money bag growing a plant, showing savings',
      },
      {
        title: 'Loan Against Property',
        text: 'Unlock larger loan amounts against your residential or commercial property for business or personal needs.',
        cta: { label: 'Explore Loan Against Property', to: '/loans/loan_against_property' },
        img: 'loan-against-property.png',
        alt: 'Hand holding a commercial building',
      },
      {
        title: 'EMI vs Rent: Should You Buy?',
        text: 'Compare buying with a home loan against renting and investing the difference, under your own assumptions.',
        cta: { label: 'Try the Calculator', to: '/calculators/emi-vs-rent' },
        img: 'emi-vs-rent.jpg',
        alt: 'Hand holding a model house',
        blend: true,
      },
    ],
  },
  {
    key: 'business',
    label: 'Business Loans',
    offers: [
      {
        title: 'Business Loan to Grow Faster',
        text: 'Working capital and expansion funding for MSMEs and self-employed professionals, compared side by side.',
        cta: { label: 'Compare Business Loans', to: '/loans/business_loan' },
        img: 'business-loan.png',
        alt: 'Briefcase with gold coins for business funding',
      },
      {
        title: 'Gold Loan in Minutes',
        text: 'Borrow against the gold jewellery you already own, with quick processing and flexible repayment.',
        cta: { label: 'Explore Gold Loans', to: '/loans/gold_loan' },
        img: 'gold-loan.png',
        alt: 'Hands holding gold jewellery',
      },
    ],
  },
  {
    key: 'vehicle-education',
    label: 'Car & Education',
    offers: [
      {
        title: 'Drive Home Your New Car',
        text: 'Car loans for new and used vehicles with flexible tenures. Compare offers and apply online.',
        cta: { label: 'Explore Car Loans', to: '/loans/car_loan' },
        img: 'car-loan.png',
        alt: 'Hand holding a model car and car key',
      },
      {
        title: 'Education Loan for Studies Abroad',
        text: 'Fund tuition, living costs and travel for higher studies in India or overseas.',
        cta: { label: 'Explore Education Loans', to: '/loans/education_loan' },
        more: { label: 'Tax Benefit', to: '/calculators/tax-benefit' },
        img: 'education-loan.png',
        alt: 'Piggy bank wearing a graduation cap',
      },
    ],
  },
  {
    key: 'insurance',
    label: 'Insurance',
    offers: [
      {
        title: 'Health Insurance for Your Family',
        text: 'Cover hospitalisation and medical expenses for your whole family with one floater plan.',
        cta: { label: 'Compare Plans', to: '/insurance/health_insurance' },
        more: { label: 'Estimate Cover', to: '/calculators/health-cover' },
        img: 'health-insurance.png',
        alt: 'Happy family of four',
      },
      {
        title: 'Term Life Insurance',
        text: 'High life cover at an affordable premium to protect your family’s future.',
        cta: { label: 'Compare Plans', to: '/insurance/term_insurance' },
        more: { label: 'Estimate Cover', to: '/calculators/term-cover' },
        img: 'term-insurance.png',
        alt: 'Umbrella protecting a family',
      },
      {
        title: 'Car & Two-Wheeler Insurance',
        text: 'Comprehensive and third-party cover for your car or bike, with no-claim bonus benefits.',
        cta: { label: 'Compare Plans', to: '/insurance/car_insurance' },
        more: { label: 'Two-Wheeler', to: '/insurance/two_wheeler_insurance' },
        img: 'motor-insurance.png',
        alt: 'White SUV',
      },
      {
        title: 'Travel Insurance',
        text: 'Cover medical emergencies, trip delays and lost baggage on trips in India and abroad.',
        cta: { label: 'Compare Plans', to: '/insurance/travel_insurance' },
        img: 'travel-insurance.png',
        alt: 'Travel suitcase',
      },
    ],
  },
];

const TONES = ['#ffcf4d', '#cfe2ff', '#c8eedb', '#ffd8c2', '#e2d8ff', '#ffdbe5'];
const INTERVAL = 5000;

function OfferCard({
  o,
  tone,
  active,
  eager,
  clone = false,
  onSelect,
}: {
  o: Offer;
  tone: string;
  active: boolean;
  eager: boolean;
  clone?: boolean;
  /** Side cards: clicking anywhere on them brings them to the centre. */
  onSelect?: () => void;
}) {
  return (
    <article
      aria-hidden={!active || clone}
      className={`ho-card relative grid h-full shrink-0 grid-cols-1 overflow-hidden rounded-[28px] md:grid-cols-[1.1fr_1fr] ${active ? 'ho-active' : ''}`}
      style={{ background: tone }}
    >
      <div className="relative z-10 flex flex-col justify-center p-7 sm:p-10 lg:p-12">
        {clone ? (
          <p className="text-2xl font-extrabold leading-tight text-[#0a1633] sm:text-3xl">
            {o.title}
          </p>
        ) : (
          <h3 className="text-2xl font-extrabold leading-tight !text-[#0a1633] sm:text-3xl">
            {o.title}
          </h3>
        )}
        <p className="mt-3 max-w-md text-[15px] leading-relaxed text-[#2c3757] sm:text-base">
          {o.text}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link
            to={o.cta.to}
            tabIndex={active ? 0 : -1}
            className="inline-flex items-center gap-2 rounded-xl bg-[#0b3a82] px-5 py-3 text-sm font-bold text-[#fff] shadow-[0_8px_20px_rgb(11_58_130/.25)] transition hover:bg-[#08306d] active:scale-[.97]"
          >
            {o.cta.label}
          </Link>
          {o.more && (
            <Link
              to={o.more.to}
              tabIndex={active ? 0 : -1}
              className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#0b3a82] px-5 py-2.5 text-sm font-bold text-[#0b3a82] transition hover:bg-[#fff]/40"
            >
              {o.more.label} <ArrowRight className="size-4" aria-hidden />
            </Link>
          )}
        </div>
      </div>
      <div className="relative flex h-48 items-end justify-center px-6 pb-4 md:h-auto md:px-8 md:pb-6 md:pt-8">
        <img
          src={`/offers/${o.img}`}
          alt={o.alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          className={`max-h-full w-auto max-w-full object-contain md:max-h-[300px] ${o.blend ? 'mix-blend-multiply' : 'drop-shadow-[0_18px_24px_rgb(10_22_51/.22)]'}`}
        />
      </div>
      {onSelect && (
        <button
          type="button"
          tabIndex={-1}
          onClick={onSelect}
          aria-label={`Show ${o.title}`}
          className="absolute inset-0 z-20 cursor-pointer rounded-[28px] focus:outline-none"
        />
      )}
    </article>
  );
}

/** Tabbed, centre-focused offer carousel (after the reference): neighbours peek in faded; every tab is in the DOM for search. */
export function HomeOffers() {
  const [tab, setTab] = useState(0);
  // Track is [clone of last, ...offers, clone of first]; pos 1..n are real cards. Stepping onto a clone animates,
  // then jumps without animation to the matching real card, so the carousel loops and both neighbours always peek.
  const [pos, setPos] = useState(1);
  const [animate, setAnimate] = useState(true);
  const [paused, setPaused] = useState(false);
  // Drag (mouse or touch) follows the pointer, then snaps one card left or right.
  const drag = useRef<{ x: number; id: number } | null>(null);
  const moved = useRef(false);
  const [dx, setDx] = useState(0);
  const wheelAcc = useRef(0);
  const wheelLock = useRef(0);
  const panels = useRef<HTMLDivElement>(null);
  const n = TABS[tab]!.offers.length;
  const step = useCallback(
    (d: number) => {
      setAnimate(true);
      setPos((p) => Math.min(Math.max(p + d, 0), n + 1));
    },
    [n],
  );
  const settle = () => {
    if (pos === 0 || pos === n + 1) {
      setAnimate(false);
      setPos(pos === 0 ? n : 1);
    }
  };
  useEffect(() => {
    if (animate) return;
    const r = requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)));
    return () => cancelAnimationFrame(r);
  }, [animate]);

  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (paused || reduce || n < 2) return;
    const t = window.setTimeout(() => step(1), INTERVAL);
    return () => window.clearTimeout(t);
  }, [pos, paused, step, n]);

  // Horizontal wheel / trackpad swipe: one card per gesture. Native listener so the page does not also scroll sideways.
  useEffect(() => {
    const el = panels.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (Date.now() < wheelLock.current) return;
      wheelAcc.current += e.deltaX;
      if (Math.abs(wheelAcc.current) > 40) {
        step(wheelAcc.current > 0 ? 1 : -1);
        wheelAcc.current = 0;
        wheelLock.current = Date.now() + 700;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [step]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag.current = { x: e.clientX, id: e.pointerId };
    moved.current = false;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const delta = e.clientX - d.x;
    if (!moved.current && Math.abs(delta) > 6) {
      moved.current = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (moved.current) setDx(delta);
  };
  const onPointerEnd = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const delta = e.clientX - d.x;
    setDx(0);
    if (moved.current && Math.abs(delta) > 60) step(delta < 0 ? 1 : -1);
  };

  const pick = (k: number) => {
    setAnimate(false);
    setTab(k);
    setPos(1);
  };

  return (
    <section className="overflow-hidden bg-[#fff] py-16 sm:py-20" aria-labelledby="ho-title">
      <div className="mx-auto max-w-7xl px-4 text-center sm:px-6 lg:px-8">
        <h2 id="ho-title" className="text-3xl font-extrabold !text-[#0a1633] sm:text-5xl">
          Loans and Insurance Made for You
        </h2>
        <div
          role="tablist"
          aria-label="Product groups"
          className="ho-tabs mx-auto mt-8 flex max-w-full gap-1 overflow-x-auto border-b border-[#e3e9f4] sm:inline-flex sm:gap-2"
        >
          {TABS.map((t, k) => (
            <button
              key={t.key}
              role="tab"
              id={`ho-tab-${t.key}`}
              aria-selected={k === tab}
              aria-controls={`ho-panel-${t.key}`}
              onClick={() => pick(k)}
              className={`relative shrink-0 whitespace-nowrap px-4 pb-3 pt-1 text-[15px] font-semibold transition sm:text-base ${
                k === tab ? 'text-[#0b3a82]' : 'text-[#4a5675] hover:text-[#0a1633]'
              }`}
            >
              {t.label}
              {k === tab && (
                <span
                  className="absolute inset-x-2 -bottom-px h-[3px] rounded-full bg-[#0b3a82]"
                  aria-hidden
                />
              )}
            </button>
          ))}
        </div>
      </div>

      <div ref={panels}>
        {TABS.map((t, k) => (
          <div
            key={t.key}
            role="tabpanel"
            id={`ho-panel-${t.key}`}
            aria-labelledby={`ho-tab-${t.key}`}
            hidden={k !== tab}
            className="mt-10"
          >
            <div
              role="region"
              aria-roledescription="carousel"
              aria-label={`${t.label} offers`}
              className="ho-viewport relative"
              onMouseEnter={() => setPaused(true)}
              onMouseLeave={() => setPaused(false)}
              onFocus={() => setPaused(true)}
              onBlur={() => setPaused(false)}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onClickCapture={(e) => {
                // A drag that ends over a link or card must not also click it.
                if (moved.current) {
                  e.preventDefault();
                  e.stopPropagation();
                  moved.current = false;
                }
              }}
              onDragStart={(e) => e.preventDefault()}
            >
              <div
                className={`ho-track flex select-none ${k === tab && animate && dx === 0 ? 'transition-transform duration-700 ease-[cubic-bezier(.22,.8,.2,1)]' : ''} motion-reduce:transition-none`}
                style={{
                  ['--i' as string]: k === tab ? pos : 1,
                  ['--dx' as string]: `${k === tab ? dx : 0}px`,
                }}
                onTransitionEnd={(e) => e.target === e.currentTarget && settle()}
              >
                {[t.offers.length - 1, ...t.offers.map((_, j) => j), 0].map((j, slot) => {
                  const clone = slot === 0 || slot === t.offers.length + 1;
                  return (
                    <OfferCard
                      key={(clone ? 'clone-' + slot + '-' : '') + t.offers[j]!.title}
                      o={t.offers[j]!}
                      tone={TONES[(j + k) % TONES.length]!}
                      active={k === tab && slot === pos}
                      eager={k === 0 && slot === 1}
                      clone={clone}
                      onSelect={
                        k === tab && Math.abs(slot - pos) === 1 ? () => step(slot - pos) : undefined
                      }
                    />
                  );
                })}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
