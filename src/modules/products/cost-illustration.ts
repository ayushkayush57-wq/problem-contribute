/**
 * All-in cost illustration (indicative only).
 *
 * Money is BigInt paise and rates are integer basis points. The EMI uses fixed-point BigInt maths (scale 1e18)
 * so there is no float rounding on money. Only the *derived effective annual rate* (a percentage, not money) uses
 * a numeric root-find and is rounded to whole basis points.
 *
 * Nothing here invents data: when the product has no rate, amount or tenure the illustration is `null`.
 */

export const ILLUSTRATION_LABEL =
  "Indicative illustration only. Not an offer or a quote. Actual cost depends on the lender's approval, your profile and the final Key Fact Statement (KFS).";
export const DEFAULT_GST_BPS = 1800;
const SCALE = 10n ** 18n;

/** Fee kinds charged at or before disbursal, so they belong in an all-in upfront cost. */
export const UPFRONT_FEE_KINDS = [
  'PROCESSING',
  'DOCUMENTATION',
  'STAMP_DUTY',
  'LEGAL',
  'VALUATION',
  'CERSAI',
  'INSURANCE',
] as const;

export interface FeeInput {
  kind: string;
  label: string;
  flatMinor: bigint | null;
  percentBps: number | null;
  minMinor: bigint | null;
  maxMinor: bigint | null;
  gstApplicable: boolean;
  platformFee?: boolean;
}

export interface FeeLine {
  kind: string;
  label: string;
  amountMinor: bigint;
  gstMinor: bigint;
  platformFee: boolean;
}

/** a*b/den rounded half up (all non-negative). */
function mulDiv(a: bigint, b: bigint, den: bigint): bigint {
  return (a * b + den / 2n) / den;
}

/** (1 + r)^n in fixed point where r is a scaled monthly rate. */
function powScaled(rScaled: bigint, n: number): bigint {
  let result = SCALE;
  let base = SCALE + rScaled;
  let e = n;
  while (e > 0) {
    if (e & 1) result = mulDiv(result, base, SCALE);
    base = mulDiv(base, base, SCALE);
    e >>= 1;
  }
  return result;
}

/** Monthly instalment in paise for a reducing-balance loan. rate 0 => straight division. */
export function computeEmiMinor(
  principalMinor: bigint,
  annualRateBps: number,
  tenureMonths: number,
): bigint {
  if (principalMinor <= 0n) throw new RangeError('principal must be positive');
  if (!Number.isInteger(tenureMonths) || tenureMonths < 1)
    throw new RangeError('tenure must be a positive whole number of months');
  if (!Number.isInteger(annualRateBps) || annualRateBps < 0)
    throw new RangeError('rate must be a non-negative whole number of basis points');
  if (annualRateBps === 0) return mulDiv(principalMinor, 1n, BigInt(tenureMonths));
  const r = (BigInt(annualRateBps) * SCALE) / (12n * 10000n);
  const pow = powScaled(r, tenureMonths);
  return mulDiv(principalMinor * r, pow, SCALE * (pow - SCALE));
}

/** Upfront fees for a principal. Fees with neither a flat amount nor a percentage are returned in `unquantified`. */
export function computeUpfrontFees(
  principalMinor: bigint,
  fees: FeeInput[],
  gstBps: number = DEFAULT_GST_BPS,
): { lines: FeeLine[]; unquantified: string[]; contingent: string[] } {
  const lines: FeeLine[] = [];
  const unquantified: string[] = [];
  const contingent: string[] = [];
  for (const fee of fees) {
    if (!(UPFRONT_FEE_KINDS as readonly string[]).includes(fee.kind)) {
      contingent.push(fee.label);
      continue;
    }
    let amount: bigint;
    if (fee.flatMinor !== null) amount = fee.flatMinor;
    else if (fee.percentBps !== null) {
      amount = mulDiv(principalMinor, BigInt(fee.percentBps), 10000n);
      if (fee.minMinor !== null && amount < fee.minMinor) amount = fee.minMinor;
      if (fee.maxMinor !== null && amount > fee.maxMinor) amount = fee.maxMinor;
    } else {
      unquantified.push(fee.label);
      continue;
    }
    const gst = fee.gstApplicable ? mulDiv(amount, BigInt(gstBps), 10000n) : 0n;
    lines.push({
      kind: fee.kind,
      label: fee.label,
      amountMinor: amount,
      gstMinor: gst,
      platformFee: fee.platformFee === true,
    });
  }
  return { lines, unquantified, contingent };
}

/**
 * Effective annual rate (nominal, monthly compounding x12, in bps) of the cash flows: receive
 * principal - upfront costs now, pay `emi` for `n` months. Numeric root-find on a rate, not on money.
 */
export function effectiveAnnualRateBps(
  netDisbursedMinor: bigint,
  emiMinor: bigint,
  tenureMonths: number,
): number | null {
  if (netDisbursedMinor <= 0n) return null;
  const pv = Number(netDisbursedMinor);
  const emi = Number(emiMinor);
  const presentValue = (i: number): number =>
    i === 0 ? emi * tenureMonths : (emi * (1 - Math.pow(1 + i, -tenureMonths))) / i;
  if (presentValue(0) < pv) return null; // payments never repay the net amount
  let lo = 0;
  let hi = 1; // 100% per month is far beyond any real loan
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (presentValue(mid) > pv) lo = mid;
    else hi = mid;
  }
  return Math.round(((lo + hi) / 2) * 12 * 10000);
}

export interface CostScenario {
  label: string;
  annualRateBps: number;
  emiMinor: bigint;
  totalInterestMinor: bigint;
  upfrontFeesMinor: bigint;
  gstOnFeesMinor: bigint;
  /** EMIs x tenure + upfront fees + GST on fees. Excludes contingent charges (late payment, prepayment...). */
  totalPayableMinor: bigint;
  effectiveAprBps: number | null;
}
export interface CostIllustrationResult {
  principalMinor: bigint;
  tenureMonths: number;
  gstBps: number;
  scenarios: CostScenario[];
  feeLines: FeeLine[];
  feesSupplied: boolean;
  notIncluded: { unquantifiedFees: string[]; contingentCharges: string[] };
}

export function buildScenario(
  label: string,
  principalMinor: bigint,
  tenureMonths: number,
  annualRateBps: number,
  upfront: { lines: FeeLine[] },
): CostScenario {
  const emi = computeEmiMinor(principalMinor, annualRateBps, tenureMonths);
  const feesTotal = upfront.lines.reduce((a, l) => a + l.amountMinor, 0n);
  const gstTotal = upfront.lines.reduce((a, l) => a + l.gstMinor, 0n);
  const repaid = emi * BigInt(tenureMonths);
  return {
    label,
    annualRateBps,
    emiMinor: emi,
    totalInterestMinor: repaid > principalMinor ? repaid - principalMinor : 0n,
    upfrontFeesMinor: feesTotal,
    gstOnFeesMinor: gstTotal,
    totalPayableMinor: repaid + feesTotal + gstTotal,
    effectiveAprBps: effectiveAnnualRateBps(
      principalMinor - feesTotal - gstTotal,
      emi,
      tenureMonths,
    ),
  };
}

/** Sample amount (paise) and tenure (months) per loan type; clamped into the product's own range. */
const SAMPLES: Record<string, [number, number]> = {
  PERSONAL: [500_000, 36],
  HOME: [5_000_000, 240],
  LAP: [5_000_000, 120],
  BUSINESS: [1_000_000, 36],
  EDUCATION: [1_000_000, 84],
  AUTO: [800_000, 60],
  TWO_WHEELER: [100_000, 36],
  GOLD: [100_000, 12],
  SECURITIES: [1_000_000, 12],
  BALANCE_TRANSFER: [3_000_000, 180],
};

export interface LoanLike {
  loanType: string;
  minAmountMinor: bigint | null;
  maxAmountMinor: bigint | null;
  minRateBps: number | null;
  maxRateBps: number | null;
  minTenureMonths: number | null;
  maxTenureMonths: number | null;
}

const clamp = (v: bigint, lo: bigint | null, hi: bigint | null): bigint => {
  let x = v;
  if (lo !== null && x < lo) x = lo;
  if (hi !== null && x > hi) x = hi;
  return x;
};

/**
 * Returns null unless the product has at least a rate (the sample amount and tenure are chosen
 * from the product's own limits, and are always disclosed in the result).
 */
export function buildCostIllustration(
  loan: LoanLike,
  fees: FeeInput[],
  gstBps: number = DEFAULT_GST_BPS,
): CostIllustrationResult | null {
  const lowRate = loan.minRateBps ?? loan.maxRateBps;
  if (lowRate === null) return null;
  const sample = SAMPLES[loan.loanType.toUpperCase()];
  if (!sample) return null;
  const principalMinor = clamp(BigInt(sample[0]) * 100n, loan.minAmountMinor, loan.maxAmountMinor);
  if (principalMinor <= 0n) return null;
  const tenureMonths = Number(
    clamp(
      BigInt(sample[1]),
      loan.minTenureMonths === null ? null : BigInt(loan.minTenureMonths),
      loan.maxTenureMonths === null ? null : BigInt(loan.maxTenureMonths),
    ),
  );
  if (tenureMonths < 1) return null;
  const upfront = computeUpfrontFees(principalMinor, fees, gstBps);
  const scenarios = [
    buildScenario('At the lowest published rate', principalMinor, tenureMonths, lowRate, upfront),
  ];
  if (loan.maxRateBps !== null && loan.maxRateBps !== lowRate)
    scenarios.push(
      buildScenario(
        'At the highest published rate',
        principalMinor,
        tenureMonths,
        loan.maxRateBps,
        upfront,
      ),
    );
  return {
    principalMinor,
    tenureMonths,
    gstBps,
    scenarios,
    feeLines: upfront.lines,
    feesSupplied: fees.length > 0,
    notIncluded: { unquantifiedFees: upfront.unquantified, contingentCharges: upfront.contingent },
  };
}

/** JSON-safe projection (bigint -> string) with the mandatory indicative label. */
export function presentCostIllustration(r: CostIllustrationResult | null) {
  if (!r) return null;
  const s = (v: bigint) => v.toString();
  return {
    label: ILLUSTRATION_LABEL,
    indicative: true as const,
    sampleAmountMinor: s(r.principalMinor),
    sampleTenureMonths: r.tenureMonths,
    gstAssumptionBps: r.gstBps,
    method:
      'Reducing-balance EMI on the sample amount and tenure, plus upfront fees and GST on fees. Contingent charges (late payment, prepayment, bounce) are not included.',
    feesSupplied: r.feesSupplied,
    scenarios: r.scenarios.map((x) => ({
      label: x.label,
      annualRateBps: x.annualRateBps,
      emiMinor: s(x.emiMinor),
      totalInterestMinor: s(x.totalInterestMinor),
      upfrontFeesMinor: s(x.upfrontFeesMinor),
      gstOnFeesMinor: s(x.gstOnFeesMinor),
      totalPayableMinor: s(x.totalPayableMinor),
      effectiveAprBps: x.effectiveAprBps,
    })),
    feeLines: r.feeLines.map((l) => ({
      kind: l.kind,
      label: l.label,
      amountMinor: s(l.amountMinor),
      gstMinor: s(l.gstMinor),
      platformFee: l.platformFee,
    })),
    notIncluded: r.notIncluded,
  };
}
