import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plane } from 'lucide-react';
import { Link } from 'react-router-dom';

interface Banner {
  key: string;
  /** Headline: first line white, second line in the accent colour. */
  title: [string, string];
  /** Keyword-rich supporting line (it is real text, so search engines read it). */
  text: string;
  cta: string;
  to: string;
  /** Solid banner colour; the photo fades into it, so it should be dark enough for white copy. */
  bg: string;
  /** Accent colour for the second headline line and the corner shapes. */
  accent: string;
  /** Photo in /public/banners (Unsplash License: free for commercial use, no attribution required). */
  image: string;
  /** Describes the photo for screen readers. */
  alt: string;
  /** CSS object-position, so the subject stays in frame as the panel changes shape. */
  focus: string;
}

const BANNERS: Banner[] = [
  {
    key: 'education',
    title: ['Your University Plans,', 'Funded Right'],
    text: 'Compare education loans for studies in India and abroad, covering tuition, living costs and travel.',
    cta: 'Apply Now',
    to: '/loans/education_loan',
    bg: '#0b3478',
    accent: '#ffc928',
    image: '/banners/education.jpg',
    alt: 'Smiling graduate in cap and gown at a university commencement',
    focus: '55% 30%',
  },
  {
    key: 'home',
    title: ['Your Dream Home,', 'Within Reach'],
    text: 'Compare home loan interest rates from leading banks and NBFCs, and check your EMI before you apply.',
    cta: 'Compare Home Loans',
    to: '/loans/home_loan',
    bg: '#0b4a45',
    accent: '#7ef0c0',
    image: '/banners/home.jpg',
    alt: 'Happy family celebrating in their home',
    focus: '50% 30%',
  },
  {
    key: 'car',
    title: ['Your New Car,', 'Sooner Than You Think'],
    text: 'Car loans for new and used vehicles with flexible tenures. Compare offers and apply online in minutes.',
    cta: 'Explore Car Loans',
    to: '/loans/car_loan',
    bg: '#2b2f45',
    accent: '#ffb86b',
    image: '/banners/car.jpg',
    alt: 'White SUV parked on an open field',
    focus: '50% 58%',
  },
  {
    key: 'business',
    title: ['Fuel Your Business', 'Growth'],
    text: 'Business loans and MSME working capital from verified lenders, compared side by side in one place.',
    cta: 'Get Business Funding',
    to: '/loans/business_loan',
    bg: '#14275c',
    accent: '#5fd3ff',
    image: '/banners/business.jpg',
    alt: 'Small business owner at his food stall',
    focus: '50% 55%',
  },
  {
    key: 'personal',
    title: ['Big Plans? Personal Loans', 'Made Simple'],
    text: 'Instant personal loans for weddings, travel, medical bills or home upgrades. Check eligibility online.',
    cta: 'Check Eligibility',
    to: '/loans/personal_loan',
    bg: '#5e1832',
    accent: '#ffd36b',
    image: '/banners/personal.jpg',
    alt: 'Smiling couple in traditional Indian wedding attire',
    focus: '50% 40%',
  },
];

const INTERVAL = 3000;

function Slide({ b, active, index }: { b: Banner; active: boolean; index: number }) {
  return (
    <div
      role="group"
      aria-roledescription="slide"
      aria-label={`${index + 1} of ${BANNERS.length}`}
      aria-hidden={!active}
      className="relative w-full shrink-0 overflow-hidden"
      style={{ background: b.bg }}
    >
      {/* photo: right ~42% on desktop, fading left into the banner colour; a top band on mobile, fading down */}
      <div className="hb-photo absolute inset-x-0 top-0 h-60 md:inset-y-0 md:left-auto md:right-0 md:h-auto md:w-[44%]">
        <img
          src={b.image}
          alt={b.alt}
          loading={index === 0 ? 'eager' : 'lazy'}
          fetchPriority={index === 0 ? 'high' : 'auto'}
          decoding="async"
          className="size-full object-cover"
          style={{ objectPosition: b.focus }}
        />
      </div>

      {/* corner shapes, after the reference: an accent sweep top-left and a disc bottom-right */}
      <svg
        className="pointer-events-none absolute -left-8 -top-8 hidden h-[150%] w-[30%] min-w-[220px] md:block"
        viewBox="0 0 400 400"
        preserveAspectRatio="xMinYMin meet"
        aria-hidden
      >
        <path d="M0 0H300C210 40 150 110 120 200C95 275 50 330 0 360Z" fill={b.accent} />
        <path
          d="M300 0H400C290 50 210 130 175 230C150 300 95 360 0 400V360C50 330 95 275 120 200C150 110 210 40 300 0Z"
          fill="#fff"
          fillOpacity=".12"
        />
      </svg>
      <svg
        className="pointer-events-none absolute -bottom-20 -right-12 hidden h-[60%] w-[16%] min-w-[120px] md:block"
        viewBox="0 0 200 200"
        aria-hidden
      >
        <circle cx="160" cy="160" r="120" fill={b.accent} />
      </svg>
      {/* dotted flight path, purely decorative */}
      <svg
        className="pointer-events-none absolute left-[56%] top-[14%] hidden h-12 w-36 md:block"
        viewBox="0 0 160 48"
        aria-hidden
      >
        <path d="M2 44C40 44 50 6 90 10S130 40 150 8" fill="none" stroke="#fff" strokeOpacity=".55" strokeDasharray="3 5" />
      </svg>
      <Plane className="pointer-events-none absolute left-[65%] top-[11%] hidden size-4 rotate-12 text-white/75 md:block" aria-hidden />

      <div className="relative flex min-h-[440px] flex-col justify-end px-6 pb-10 pt-52 md:min-h-[420px] md:justify-center md:py-12 md:pl-[18%] md:pr-[45%]">
        <div className="text-center">
          <h2 className="text-2xl font-extrabold leading-tight !text-white sm:text-3xl lg:text-[2.2rem]">
            {b.title[0]}
            <span className="block" style={{ color: b.accent }}>
              {b.title[1]}
            </span>
          </h2>
          <p className="mx-auto mt-3 max-w-md text-sm text-white/85 sm:text-base">{b.text}</p>
          <Link
            to={b.to}
            tabIndex={active ? 0 : -1}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-bold text-[#0a1633] shadow-[0_10px_24px_rgb(0_0_0/.25)] transition hover:-translate-y-0.5 active:scale-[.97]"
          >
            {b.cta} <ChevronRight className="size-4" aria-hidden />
          </Link>
        </div>
      </div>
    </div>
  );
}

/** Topic banners under the hero: advances every 3s, pauses on hover/focus, swipeable, and still under reduced motion. */
export function HomeBanners() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const touch = useRef<number | null>(null);
  const n = BANNERS.length;
  const go = useCallback((k: number) => setI(((k % n) + n) % n), [n]);

  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (paused || reduce) return;
    const t = window.setTimeout(() => go(i + 1), INTERVAL);
    return () => window.clearTimeout(t);
  }, [i, paused, go]);

  return (
    <section className="bg-white py-10 sm:py-14" aria-label="Featured loan offers">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div
          role="region"
          aria-roledescription="carousel"
          aria-label="Loan offers"
          className="group relative overflow-hidden rounded-[28px] shadow-[0_18px_50px_rgb(10_22_51/.18)]"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
          onTouchStart={(e) => (touch.current = e.touches[0]?.clientX ?? null)}
          onTouchEnd={(e) => {
            const start = touch.current;
            const end = e.changedTouches[0]?.clientX;
            touch.current = null;
            if (start == null || end == null || Math.abs(end - start) < 40) return;
            go(end < start ? i + 1 : i - 1);
          }}
        >
          <div
            className="flex transition-transform duration-700 ease-[cubic-bezier(.22,.8,.2,1)] motion-reduce:transition-none"
            style={{ transform: `translateX(-${i * 100}%)` }}
          >
            {BANNERS.map((b, k) => (
              <Slide key={b.key} b={b} active={k === i} index={k} />
            ))}
          </div>
          <button
            type="button"
            onClick={() => go(i - 1)}
            aria-label="Previous offer"
            className="absolute left-3 top-1/2 hidden size-10 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-[#0a1633] opacity-0 shadow transition group-hover:opacity-100 focus-visible:opacity-100 sm:grid"
          >
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => go(i + 1)}
            aria-label="Next offer"
            className="absolute right-3 top-1/2 hidden size-10 -translate-y-1/2 place-items-center rounded-full bg-white/90 text-[#0a1633] opacity-0 shadow transition group-hover:opacity-100 focus-visible:opacity-100 sm:grid"
          >
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
        <div className="mt-5 flex justify-center gap-2">
          {BANNERS.map((b, k) => (
            <button
              key={b.key}
              type="button"
              onClick={() => go(k)}
              aria-label={`Show offer ${k + 1}: ${b.title.join(' ')}`}
              aria-current={k === i}
              className={`h-2.5 rounded-full transition-all ${k === i ? 'w-7 bg-[#1fd39a]' : 'w-2.5 bg-[#cfd5e2] hover:bg-[#aab3c7]'}`}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
