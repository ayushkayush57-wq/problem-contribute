import { formatBps, formatPaiseCompact } from '@/lib/formatting';
import type { InsuranceDetails, LoanDetails } from '../types';

const range = (a: string | null, b: string | null) => a && b && a !== b ? `${a} - ${b}` : a ?? b ?? null;
export const rateRange = (l: LoanDetails) => range(l.minRateBps === null ? null : formatBps(l.minRateBps), l.maxRateBps === null ? null : formatBps(l.maxRateBps));
export const amountRange = (min: string | null, max: string | null) => range(min === null ? null : formatPaiseCompact(min), max === null ? null : formatPaiseCompact(max));
export function tenureText(min: number | null, max: number | null, unit: 'months' | 'years' = 'months') {
  const f = (n: number) => unit === 'months' && n % 12 === 0 && n >= 12 ? `${n / 12} yr` : unit === 'months' ? `${n} mo` : `${n} yr`;
  const r = range(min === null ? null : f(min), max === null ? null : f(max)); return r;
}
export const feeRange = (l: LoanDetails) => range(l.processingFeeBpsMin === null ? null : formatBps(l.processingFeeBpsMin), l.processingFeeBpsMax === null ? null : formatBps(l.processingFeeBpsMax));
export const ageRange = (min: number | null, max: number | null) => range(min === null ? null : String(min), max === null ? null : String(max));

export interface Fact { label: string; value: string }
/** Only fields actually returned by the API are included. */
export function loanFacts(l: LoanDetails): Fact[] {
  const out: Fact[] = [];
  const push = (label: string, value: string | null) => { if (value) out.push({ label, value }); };
  push('Interest rate p.a.', rateRange(l));
  push('Loan amount', amountRange(l.minAmountMinor, l.maxAmountMinor));
  push('Tenure', tenureText(l.minTenureMonths, l.maxTenureMonths));
  push('Processing fee', feeRange(l));
  push('APR', l.aprBps === null ? null : formatBps(l.aprBps));
  push('Age', ageRange(l.minAge, l.maxAge));
  return out;
}
export function insuranceFacts(i: InsuranceDetails): Fact[] {
  const out: Fact[] = [];
  const push = (label: string, value: string | null) => { if (value) out.push({ label, value }); };
  push('Cover', amountRange(i.minCoverMinor, i.maxCoverMinor));
  push('Entry age', ageRange(i.minEntryAge, i.maxEntryAge));
  push('Policy term', tenureText(i.minTermYears, i.maxTermYears, 'years'));
  push('Waiting period', i.waitingPeriodDays === null ? null : `${i.waitingPeriodDays} days`);
  push('Co-pay', i.copayPercent === null ? null : `${i.copayPercent}%`);
  return out;
}
