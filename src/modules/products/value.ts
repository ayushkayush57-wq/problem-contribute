import { emiMinor, schedule } from '../calculators/calculators';

/**
 * What a product costs a borrower, or gives a buyer, for a stated need. Pure functions over stored figures; the numbers
 * come from the same calculator the EMI page uses, so a comparison and a calculator can never disagree.
 * Every result says what it assumed, and a missing input yields a reason, never a zero.
 */
export interface LoanValueInput {
  minRateBps: number | null;
  maxRateBps: number | null;
  processingFeeBpsMin: number | null;
  processingFeeBpsMax: number | null;
  minAmountMinor: number | null;
  maxAmountMinor: number | null;
  minTenureMonths: number | null;
  maxTenureMonths: number | null;
}
export interface Scenario {
  rateBps: number;
  emiMinor: number;
  totalInterestMinor: number;
  processingFeeMinor: number | null;
  /** Interest plus processing fee (before GST). */
  totalCostMinor: number;
}
export type LoanValue =
  | {
      available: true;
      principalMinor: number;
      months: number;
      atLowestRate: Scenario;
      atHighestRate: Scenario;
      assumes: string;
    }
  | { available: false; reason: string };

const fee = (principal: number, bps: number | null) =>
  bps === null ? null : Math.round((principal * bps) / 10_000);

export function loanValue(l: LoanValueInput, principalMinor: number, months: number): LoanValue {
  if (l.minRateBps === null || l.maxRateBps === null)
    return {
      available: false,
      reason: 'The interest rate is not published, so the cost cannot be worked out',
    };
  if (l.minAmountMinor !== null && principalMinor < l.minAmountMinor)
    return { available: false, reason: "The amount is below this product's minimum" };
  if (l.maxAmountMinor !== null && principalMinor > l.maxAmountMinor)
    return { available: false, reason: "The amount is above this product's maximum" };
  if (l.minTenureMonths !== null && months < l.minTenureMonths)
    return { available: false, reason: 'The tenure is shorter than this product allows' };
  if (l.maxTenureMonths !== null && months > l.maxTenureMonths)
    return { available: false, reason: 'The tenure is longer than this product allows' };
  const at = (rateBps: number, feeBps: number | null): Scenario => {
    const s = schedule(principalMinor, rateBps, months);
    const f = fee(principalMinor, feeBps);
    return {
      rateBps,
      emiMinor: emiMinor(principalMinor, rateBps, months),
      totalInterestMinor: s.totalInterestMinor,
      processingFeeMinor: f,
      totalCostMinor: s.totalInterestMinor + (f ?? 0),
    };
  };
  return {
    available: true,
    principalMinor,
    months,
    atLowestRate: at(l.minRateBps, l.processingFeeBpsMin),
    atHighestRate: at(l.maxRateBps, l.processingFeeBpsMax),
    assumes:
      'Fixed rate for the whole tenure, at the lowest and highest rate the lender publishes; the lender decides the rate for each applicant. Processing fee before GST. Other charges are not included.',
  };
}

export interface InsuranceValueInput {
  minCoverMinor: number | null;
  premiumFromMinor: number | null;
  waitingPeriodDays: number | null;
}
export type InsuranceValue =
  | {
      available: true;
      coverPer1000PremiumMinor: number;
      waitingPeriodDays: number | null;
      adjustedCoverPer1000PremiumMinor: number | null;
      assumes: string;
    }
  | { available: false; reason: string };

/**
 * Cover per rupee of premium, with the waiting period counted. The published premium is a "from" figure and the product
 * publishes no cover for it, so the entry (minimum) cover is ASSUMED to be the one it prices. That assumption is returned
 * with the number. The adjusted figure scales by the share of the first year actually covered after the waiting period.
 */
export function insuranceValue(i: InsuranceValueInput): InsuranceValue {
  if (i.premiumFromMinor === null || i.premiumFromMinor <= 0)
    return { available: false, reason: 'The premium is not published' };
  if (i.minCoverMinor === null || i.minCoverMinor <= 0)
    return { available: false, reason: 'The cover amount is not published' };
  const per = Math.round((i.minCoverMinor / i.premiumFromMinor) * 1000);
  const waiting = i.waitingPeriodDays;
  const adjusted = waiting === null ? null : Math.round(per * (Math.max(0, 365 - waiting) / 365));
  return {
    available: true,
    coverPer1000PremiumMinor: per,
    waitingPeriodDays: waiting,
    adjustedCoverPer1000PremiumMinor: adjusted,
    assumes:
      'The published "from" premium is taken to price the minimum cover. The adjusted figure scales by the part of the first year covered after the waiting period (a waiting period that is not published is not assumed to be zero).',
  };
}
