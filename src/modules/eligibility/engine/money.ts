/**
 * Loan maths in integers. No floating point touches money: rates are fixed-point BigInt (1e18) and every
 * result is rounded to whole paise. Rates arrive in basis points (1 bps = 0.01% a year).
 */
const SCALE = 10n ** 18n;

/** Monthly rate in fixed point from an annual rate expressed in milli-bps (1/1000 of a bp). */
function monthlyRateFp(annualMilliBps: bigint): bigint {
  return (annualMilliBps * SCALE) / (10_000n * 1000n * 12n);
}

function powFp(baseFp: bigint, n: number): bigint {
  let result = SCALE;
  let b = baseFp;
  let e = n;
  while (e > 0) {
    if (e & 1) result = (result * b) / SCALE;
    b = (b * b) / SCALE;
    e >>= 1;
  }
  return result;
}

function divRound(a: bigint, b: bigint): bigint {
  return (a + b / 2n) / b;
}

/** Equated monthly instalment for a reducing-balance loan, rounded to the nearest paise. */
export function emiMinor(principal: number, rateBps: number, months: number): number {
  if (principal <= 0 || months <= 0) return 0;
  const P = BigInt(principal);
  if (rateBps <= 0) return Number(divRound(P, BigInt(months)));
  const r = monthlyRateFp(BigInt(rateBps) * 1000n);
  const pw = powFp(SCALE + r, months);
  return Number(divRound(P * r * pw, (pw - SCALE) * SCALE));
}

/** EMI under a FLAT rate: interest is charged on the original principal for the whole term. */
export function flatEmiMinor(principal: number, rateBps: number, months: number): number {
  if (principal <= 0 || months <= 0) return 0;
  const P = BigInt(principal);
  const interest = divRound(P * BigInt(rateBps) * BigInt(months), 10_000n * 12n);
  return Number(divRound(P + interest, BigInt(months)));
}

/** Present value of `months` instalments at the given rate, in milli-bps (floor). The inverse of emiMinor. */
function pvMilli(emi: number, annualMilliBps: bigint, months: number): bigint {
  if (emi <= 0 || months <= 0) return 0n;
  const E = BigInt(emi);
  if (annualMilliBps <= 0n) return E * BigInt(months);
  const r = monthlyRateFp(annualMilliBps);
  if (r === 0n) return E * BigInt(months);
  const pw = powFp(SCALE + r, months);
  return (E * (pw - SCALE) * SCALE) / (r * pw);
}

/** Largest principal whose reducing-balance EMI does not exceed `emi` (floor). */
export function principalForEmi(emi: number, rateBps: number, months: number): number {
  return Number(pvMilli(emi, BigInt(rateBps) * 1000n, months));
}

/**
 * Annualised percentage rate: the yearly rate (in bps, rounded) at which the discounted instalments equal the amount
 * the borrower actually receives (principal less upfront costs). Solved by bisection in integer milli-bps.
 */
export function aprBps(
  principal: number,
  upfrontCostsMinor: number,
  emi: number,
  months: number,
): number {
  const received = principal - upfrontCostsMinor;
  if (principal <= 0 || months <= 0 || emi <= 0 || received <= 0) return 0;
  const target = BigInt(received);
  let lo = 0n;
  let hi = 10_000n * 1000n * 3n; // 300% a year
  if (pvMilli(emi, lo, months) <= target) return 0;
  for (let i = 0; i < 70 && hi - lo > 1n; i++) {
    const mid = (lo + hi) / 2n;
    if (pvMilli(emi, mid, months) > target) lo = mid;
    else hi = mid;
  }
  return Number(divRound(hi, 1000n));
}

export interface FeeLike {
  kind: string;
  label: string;
  flatMinor: number | null;
  percentBps: number | null;
  minMinor: number | null;
  maxMinor: number | null;
  gstApplicable: boolean;
  platformFee: boolean;
}

/** Fee kinds charged at disbursal (counted in APR). Prepayment, late, bounce, conversion and part-payment are conditional. */
export const UPFRONT_FEE_KINDS = new Set([
  'PROCESSING',
  'DOCUMENTATION',
  'STAMP_DUTY',
  'LEGAL',
  'VALUATION',
  'INSURANCE',
  'CERSAI',
  'OTHER',
]);

export const GST_BPS = 1800;

export function feeAmount(fee: FeeLike, principal: number): number {
  let amt = 0;
  if (fee.percentBps !== null)
    amt = Number(divRound(BigInt(principal) * BigInt(fee.percentBps), 10_000n));
  else if (fee.flatMinor !== null) amt = fee.flatMinor;
  if (fee.minMinor !== null) amt = Math.max(amt, fee.minMinor);
  if (fee.maxMinor !== null) amt = Math.min(amt, fee.maxMinor);
  return amt;
}

export function gstOn(amount: number): number {
  return Number(divRound(BigInt(amount) * BigInt(GST_BPS), 10_000n));
}
