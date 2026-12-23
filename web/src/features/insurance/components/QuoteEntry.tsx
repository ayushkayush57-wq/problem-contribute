import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Bike,
  Car,
  HeartPulse,
  Plane,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import { Container } from '@/features/public/components/ui';
import { VERTICAL_DEFS } from '../verticals';
import { VERTICALS, type Vertical } from '../types';
import { useQuoteAvailability } from '../useQuoteAvailability';

/** Maps a catalogue policy type or category key to the quote journey that can price it, if any. */
export function quoteVerticalFor(
  policyType: string | null | undefined,
  categoryKey?: string | null,
): Vertical | null {
  const t = (policyType ?? '').toUpperCase();
  if (/TWO_WHEELER|BIKE|^2W$/.test(t) || categoryKey === 'two_wheeler_insurance')
    return 'two_wheeler';
  if (/^TERM/.test(t) || categoryKey === 'term_insurance') return 'term';
  if (/TRAVEL/.test(t) || categoryKey === 'travel_insurance') return 'travel';
  if (/CAR|MOTOR/.test(t) || categoryKey === 'car_insurance') return 'car';
  if (/HEALTH|FLOATER|SENIOR|TOP_UP/.test(t) || categoryKey === 'health_insurance') return 'health';
  return null;
}

const ICONS: Record<Vertical, { icon: LucideIcon; tint: string }> = {
  health: { icon: HeartPulse, tint: 'bg-rose-500/15 text-rose-600 dark:text-rose-300' },
  term: { icon: ShieldCheck, tint: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  car: { icon: Car, tint: 'bg-blue-500/15 text-blue-700 dark:text-blue-300' },
  two_wheeler: { icon: Bike, tint: 'bg-amber-500/20 text-amber-800 dark:text-amber-300' },
  travel: { icon: Plane, tint: 'bg-violet-500/15 text-violet-700 dark:text-violet-300' },
};

/** Entry strip on the insurance listing: get live premiums instead of browsing static plan cards. */
export function QuoteEntryStrip() {
  const avail = useQuoteAvailability();
  // only journeys an insurer can actually quote; none (insurers listed from published details only) = no strip
  const shown = VERTICALS.filter((v) => avail.available(v));
  if (!shown.length) return null;
  return (
    <Container className="pt-6">
      <section
        aria-labelledby="quote-entry"
        className="rounded-3xl border border-line bg-surface p-5 shadow-card sm:p-7"
      >
        <h2 id="quote-entry" className="text-xl font-extrabold sm:text-2xl">
          Get a personalised quote
        </h2>
        <p className="mt-1 text-sm text-muted">
          Answer a few questions and compare premiums from several insurers. Quotes labelled
          "Simulated quote" are development samples, not real prices.
        </p>
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {shown.map((v) => (
            <li key={v} className="min-w-0">
              <Link
                to={`/insurance/quote/${v}`}
                className="card-premium group flex h-full min-h-11 flex-col items-start gap-3 p-4 text-sm font-semibold text-navy dark:text-white"
              >
                <span
                  className={`grid size-12 place-items-center rounded-2xl ${ICONS[v].tint}`}
                  aria-hidden="true"
                >
                  {(() => {
                    const I = ICONS[v].icon;
                    return <I className="size-6" />;
                  })()}
                </span>
                <span className="flex items-center gap-1.5">
                  {VERTICAL_DEFS[v].title}
                  <ArrowRight
                    className="size-4 text-brand transition-transform group-hover:translate-x-1"
                    aria-hidden
                  />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </Container>
  );
}
