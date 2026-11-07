import { formatBps, formatPaise } from '@/lib/formatting';
import type { CheckStatus, Offer, Verdict } from './types';

export const VERDICT_LABEL: Record<Verdict, string> = {
  ELIGIBLE: 'Likely eligible',
  MAYBE: 'May be eligible',
  NOT_ELIGIBLE: 'Not available for your profile',
};
export const REASON_LABEL: Record<CheckStatus, string> = {
  pass: 'Met',
  fail: 'Not met',
  unknown: 'Needs more information',
  near: 'Close, or adjusted',
};

/** "Starting at 10.5%" / "Your estimated rate 11.75%" / "Not published". Honest about what the number is. */
export function rateText(o: Pick<Offer, 'rate'>): { label: string; value: string } {
  const r = o.rate;
  if (!r || r.bps === null) return { label: 'Interest rate', value: 'Not published' };
  if (r.label === 'ESTIMATED') return { label: 'Your estimated rate', value: `${formatBps(r.bps)} a year` };
  return { label: 'Rates start at', value: `${formatBps(r.bps)} a year` };
}

export function amountText(o: Pick<Offer, 'amount'>): { label: string; value: string } {
  const a = o.amount;
  if (!a || a.indicativeMinor === null) return { label: 'Indicative amount', value: 'Not available' };
  const capped = a.limitedBy !== 'REQUESTED';
  return { label: capped ? 'You may get up to' : 'Indicative amount', value: formatPaise(a.indicativeMinor) };
}

export function tenureText(months: number | null): string {
  if (months === null) return '—';
  const y = Math.floor(months / 12); const m = months % 12;
  return [y ? `${y} yr${y > 1 ? 's' : ''}` : '', m ? `${m} mo` : ''].filter(Boolean).join(' ') || '—';
}

export const aprText = (o: Pick<Offer, 'aprBps' | 'fees'>): string => o.aprBps === null ? 'Ask the lender' : `${formatBps(o.aprBps)}${o.fees?.basis === 'UNKNOWN' ? ' (excludes fees)' : ''}`;

export interface AffordabilityView { pct: number | null; level: 'COMFORTABLE' | 'WATCH' | 'HIGH' | 'UNKNOWN'; text: string }
/** Share of income taken by all EMIs (existing + this one), with a plain-words reading. */
export function affordabilityView(o: Pick<Offer, 'affordability'>): AffordabilityView {
  const a = o.affordability;
  if (!a || a.totalObligationsBps === null) return { pct: null, level: 'UNKNOWN', text: 'Add your income to see how affordable this EMI is.' };
  const pct = Math.round(a.totalObligationsBps / 100);
  const reading = a.level === 'COMFORTABLE' ? 'Comfortable' : a.level === 'WATCH' ? 'Stretching your budget' : 'High: over half your income';
  return { pct, level: a.level, text: `All EMIs together would be ${pct}% of your net monthly income. ${reading}.` };
}

/** Selected-for-compare rows, in display order. */
export const COMPARE_ROWS: { label: string; get: (o: Offer) => string }[] = [
  { label: 'Lender', get: (o) => o.lender.name },
  { label: 'Verdict', get: (o) => VERDICT_LABEL[o.verdict] },
  { label: 'Indicative amount', get: (o) => amountText(o).value },
  { label: 'EMI a month', get: (o) => formatPaise(o.emiMinor) },
  { label: 'Interest rate', get: (o) => `${rateText(o).label}: ${rateText(o).value}` },
  { label: 'APR with fees', get: (o) => aprText(o) },
  { label: 'Tenure', get: (o) => tenureText(o.tenureMonths) },
  { label: 'Total interest', get: (o) => formatPaise(o.totalInterestMinor) },
  { label: 'Upfront fees incl. GST', get: (o) => (o.fees ? formatPaise(String(BigInt(o.fees.upfrontMinor) + BigInt(o.fees.gstMinor))) : '—') },
  { label: 'Total payable', get: (o) => formatPaise(o.totalPayableMinor) },
];

/** Reasons that explain a "not eligible" verdict. */
export const failedReasons = (o: Pick<Offer, 'reasons'>) => o.reasons.filter((r) => r.status === 'fail');

export const MAX_COMPARE = 3;
export function toggleCompare(sel: string[], id: string): string[] {
  if (sel.includes(id)) return sel.filter((x) => x !== id);
  return sel.length >= MAX_COMPARE ? sel : [...sel, id];
}
