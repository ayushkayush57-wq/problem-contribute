import Decimal from 'decimal.js';

/**
 * Pure financial calculators. All money is integer minor units (paise); rates are basis points.
 * Arithmetic uses decimal.js (no binary floating point). Rounding: ROUND_HALF_UP to whole paise,
 * applied to each monthly interest component and to the EMI; the final instalment absorbs the residue.
 */
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const CALC_VERSION = {
  emi: 'emi-v1',
  affordability: 'affordability-v1',
  balanceTransfer: 'bt-v1',
  termCover: 'term-cover-v1',
} as const;

export const LIMITS = {
  maxPrincipalMinor: 1_000_000_000_000, // 100 crore INR
  maxTenureMonths: 480,
  maxRateBps: 10_000,
} as const;

export const DISCLAIMER =
  'Illustrative estimate based on the inputs you provided. It is not a loan offer, approval, insurance quote or advice. Actual terms are set by the lender or insurer.';

export interface ScheduleRow {
  month: number;
  emiMinor: number;
  principalMinor: number;
  interestMinor: number;
  closingBalanceMinor: number;
}

const D = (n: number | Decimal): Decimal => new Decimal(n);
const toMinor = (d: Decimal): number => d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

function monthlyRate(rateBps: number): Decimal {
  return D(rateBps).div(10_000).div(12);
}

function check(principalMinor: number, rateBps: number, months: number): void {
  if (
    !Number.isInteger(principalMinor) ||
    principalMinor <= 0 ||
    principalMinor > LIMITS.maxPrincipalMinor
  )
    throw new RangeError('principal out of range');
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > LIMITS.maxRateBps)
    throw new RangeError('rate out of range');
  if (!Number.isInteger(months) || months < 1 || months > LIMITS.maxTenureMonths)
    throw new RangeError('tenure out of range');
}

export function emiMinor(principalMinor: number, rateBps: number, months: number): number {
  check(principalMinor, rateBps, months);
  const r = monthlyRate(rateBps);
  if (r.isZero()) return toMinor(D(principalMinor).div(months));
  const f = r.plus(1).pow(months);
  return toMinor(D(principalMinor).mul(r).mul(f).div(f.minus(1)));
}

export function schedule(principalMinor: number, rateBps: number, months: number) {
  const emi = emiMinor(principalMinor, rateBps, months);
  const r = monthlyRate(rateBps);
  let balance = principalMinor;
  const rows: ScheduleRow[] = [];
  let totalInterest = 0;
  for (let m = 1; m <= months; m++) {
    const interest = toMinor(D(balance).mul(r));
    let principal = emi - interest;
    let pay = emi;
    if (m === months || principal > balance) {
      principal = balance;
      pay = principal + interest;
    }
    balance -= principal;
    totalInterest += interest;
    rows.push({
      month: m,
      emiMinor: pay,
      principalMinor: principal,
      interestMinor: interest,
      closingBalanceMinor: balance,
    });
  }
  return {
    version: CALC_VERSION.emi,
    emiMinor: emi,
    totalInterestMinor: totalInterest,
    totalPayableMinor: principalMinor + totalInterest,
    rows,
    disclaimer: DISCLAIMER,
  };
}

export function affordability(i: {
  monthlyIncomeMinor: number;
  existingEmiMinor: number;
  foirPercent: number;
  rateBps: number;
  tenureMonths: number;
}) {
  if (
    i.monthlyIncomeMinor <= 0 ||
    i.existingEmiMinor < 0 ||
    i.foirPercent <= 0 ||
    i.foirPercent > 80
  )
    throw new RangeError('invalid affordability inputs');
  if (
    i.rateBps < 0 ||
    i.rateBps > LIMITS.maxRateBps ||
    i.tenureMonths < 1 ||
    i.tenureMonths > LIMITS.maxTenureMonths
  )
    throw new RangeError('invalid affordability inputs');
  const maxEmi = D(i.monthlyIncomeMinor).mul(i.foirPercent).div(100).minus(i.existingEmiMinor);
  if (maxEmi.lte(0))
    return {
      version: CALC_VERSION.affordability,
      maxEmiMinor: 0,
      maxPrincipalMinor: 0,
      assumptions: assumptions(i.foirPercent),
      disclaimer: DISCLAIMER,
    };
  const r = monthlyRate(i.rateBps);
  let principal: Decimal;
  if (r.isZero()) principal = maxEmi.mul(i.tenureMonths);
  else {
    const f = r.plus(1).pow(i.tenureMonths);
    principal = maxEmi.mul(f.minus(1)).div(r.mul(f));
  }
  // round DOWN: never overstate what someone can afford
  return {
    version: CALC_VERSION.affordability,
    maxEmiMinor: maxEmi.toDecimalPlaces(0, Decimal.ROUND_DOWN).toNumber(),
    maxPrincipalMinor: Math.min(
      principal.toDecimalPlaces(0, Decimal.ROUND_DOWN).toNumber(),
      LIMITS.maxPrincipalMinor,
    ),
    assumptions: assumptions(i.foirPercent),
    disclaimer: DISCLAIMER,
  };
}

const assumptions = (foir: number): string[] => [
  `Fixed-obligation-to-income ratio (FOIR) of ${foir}% is assumed; lenders apply their own policy.`,
  'Fixed interest rate for the full tenure.',
  'Other income, credit history and property/vehicle value are not considered.',
];

export function balanceTransfer(i: {
  outstandingMinor: number;
  remainingMonths: number;
  currentRateBps: number;
  newRateBps: number;
  newTenureMonths?: number;
  processingFeeBps: number;
  otherChargesMinor: number;
}) {
  const newTenure = i.newTenureMonths ?? i.remainingMonths;
  const cur = schedule(i.outstandingMinor, i.currentRateBps, i.remainingMonths);
  const nxt = schedule(i.outstandingMinor, i.newRateBps, newTenure);
  const fee =
    toMinor(D(i.outstandingMinor).mul(i.processingFeeBps).div(10_000)) + i.otherChargesMinor;
  const savings = cur.totalPayableMinor - (nxt.totalPayableMinor + fee);
  return {
    version: CALC_VERSION.balanceTransfer,
    currentEmiMinor: cur.emiMinor,
    newEmiMinor: nxt.emiMinor,
    currentTotalPayableMinor: cur.totalPayableMinor,
    newTotalPayableMinor: nxt.totalPayableMinor,
    transferCostsMinor: fee,
    netSavingsMinor: savings,
    worthConsidering: savings > 0,
    assumptions: [
      'Fixed rates on both loans.',
      'Foreclosure charges on the existing loan are NOT included; check with your current lender.',
      ...(newTenure !== i.remainingMonths
        ? ['A different tenure changes the total payable; compare like for like.']
        : []),
    ],
    disclaimer: DISCLAIMER,
  };
}

/** Income-multiple method. Deliberately simple and transparent; not a substitute for a needs analysis. */
export function termCoverNeed(i: {
  age: number;
  retirementAge: number;
  annualIncomeMinor: number;
  liabilitiesMinor: number;
  existingCoverMinor: number;
  savingsMinor: number;
  incomeMultiple: number;
}) {
  if (i.age < 18 || i.age > 80 || i.retirementAge <= i.age || i.retirementAge > 75)
    throw new RangeError('invalid ages');
  if (i.annualIncomeMinor <= 0 || i.incomeMultiple < 1 || i.incomeMultiple > 30)
    throw new RangeError('invalid income inputs');
  const years = i.retirementAge - i.age;
  const multiple = Math.min(i.incomeMultiple, years);
  const need = D(i.annualIncomeMinor)
    .mul(multiple)
    .plus(i.liabilitiesMinor)
    .minus(i.existingCoverMinor)
    .minus(i.savingsMinor);
  return {
    version: CALC_VERSION.termCover,
    suggestedCoverMinor: Math.max(0, need.toDecimalPlaces(0, Decimal.ROUND_UP).toNumber()),
    incomeMultipleUsed: multiple,
    yearsToRetirement: years,
    assumptions: [
      'Cover = annual income × multiple (capped at years to retirement) + liabilities − existing cover − liquid savings.',
      'Inflation, dependants and goals are not modelled.',
    ],
    disclaimer:
      DISCLAIMER + ' Premiums cannot be estimated here; only an insurer-issued quote is valid.',
  };
}
