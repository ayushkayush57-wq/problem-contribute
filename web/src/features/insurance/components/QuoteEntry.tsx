import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Container } from '@/features/public/components/ui';
import { VERTICAL_DEFS } from '../verticals';
import { VERTICALS, type Vertical } from '../types';

/** Maps a catalogue policy type or category key to the quote journey that can price it, if any. */
export function quoteVerticalFor(policyType: string | null | undefined, categoryKey?: string | null): Vertical | null {
  const t = (policyType ?? '').toUpperCase();
  if (/TWO_WHEELER|BIKE|^2W$/.test(t) || categoryKey === 'two_wheeler_insurance') return 'two_wheeler';
  if (/^TERM/.test(t) || categoryKey === 'term_insurance') return 'term';
  if (/TRAVEL/.test(t) || categoryKey === 'travel_insurance') return 'travel';
  if (/CAR|MOTOR/.test(t) || categoryKey === 'car_insurance') return 'car';
  if (/HEALTH|FLOATER|SENIOR|TOP_UP/.test(t) || categoryKey === 'health_insurance') return 'health';
  return null;
}

/** Entry strip on the insurance listing: get live premiums instead of browsing static plan cards. */
export function QuoteEntryStrip() {
  return (
    <Container className="pt-6">
      <section aria-labelledby="quote-entry" className="rounded-2xl border border-line bg-surface p-5 shadow-card">
        <h2 id="quote-entry" className="text-lg font-bold">Get a personalised quote</h2>
        <p className="mt-1 text-sm text-muted">Answer a few questions and compare premiums from several insurers. Quotes labelled "Simulated quote" are development samples, not real prices.</p>
        <ul className="mt-4 flex flex-wrap gap-2">
          {VERTICALS.map((v) => (
            <li key={v}><Link to={`/insurance/quote/${v}`} className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line px-4 text-sm font-medium text-navy hover:bg-surface-blue">{VERTICAL_DEFS[v].title}<ArrowRight className="size-4" aria-hidden /></Link></li>))}
        </ul>
      </section>
    </Container>
  );
}
