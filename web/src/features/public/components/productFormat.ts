import { formatBps, formatPaiseCompact } from '@/lib/formatting';
import { feeAmountText } from './catalogFormat';
import type { InsuranceDetails, LoanDetails, PublicFee } from '../types';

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
const fyShort = (y: number) => `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;
/** Only fields actually returned by the API are included; APR shows "Ask lender" when not supplied (never a guess). */
export function loanFacts(l: LoanDetails, fees: PublicFee[] = []): Fact[] {
  const out: Fact[] = [];
  const push = (label: string, value: string | null) => { if (value) out.push({ label, value }); };
  const processing = fees.find((f) => f.kind === 'PROCESSING');
  push('Interest rate p.a.', rateRange(l));
  push('APR', l.aprBps !== null ? formatBps(l.aprBps) : l.aprMinBps != null ? formatBps(l.aprMinBps) : 'Ask lender');
  push('Processing fee', processing ? feeAmountText(processing) : feeRange(l));
  push('Loan amount', amountRange(l.minAmountMinor, l.maxAmountMinor));
  push('Tenure', tenureText(l.minTenureMonths, l.maxTenureMonths));
  push('Age', ageRange(l.minAge, l.maxAge));
  return out;
}
export function insuranceFacts(i: InsuranceDetails): Fact[] {
  const out: Fact[] = [];
  const push = (label: string, value: string | null) => { if (value) out.push({ label, value }); };
  push('Cover', amountRange(i.minCoverMinor, i.maxCoverMinor));
  push('Claim settlement ratio', i.claimSettlementRatioBps != null ? `${formatBps(i.claimSettlementRatioBps)}${i.csrYear ? ` (${fyShort(i.csrYear)})` : ''}` : 'Not supplied');
  push('Network hospitals', i.networkHospitalCount != null ? i.networkHospitalCount.toLocaleString('en-IN') : null);
  push('Network garages', i.networkGarageCount != null ? i.networkGarageCount.toLocaleString('en-IN') : null);
  push('Entry age', ageRange(i.minEntryAge, i.maxEntryAge));
  push('Policy term', tenureText(i.minTermYears, i.maxTermYears, 'years'));
  push('Waiting period', i.waitingPeriodDays === null ? null : `${i.waitingPeriodDays} days`);
  push('Co-pay', i.copayPercent === null ? null : `${i.copayPercent}%`);
  return out;
}
