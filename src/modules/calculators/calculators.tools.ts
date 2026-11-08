import Decimal from 'decimal.js';
import { DISCLAIMER, emiMinor, LIMITS, schedule } from './calculators';

/**
 * E10 calculators (v2 family). Pure functions: integer paise / basis points in and out, decimal.js inside,
 * no I/O. Config that changes over time (tax caps, depreciation, GST) is passed in by the controller from settings.
 * Every result carries `version`, `assumptions`, `disclaimer` and a declarative `view` the web client renders
 * generically (so adding a calculator needs no new result component).
 */
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export const TOOLS_VERSION = {
  prepayment: 'prepayment-v1',
  foreclosure: 'foreclosure-v1',
  compare: 'loan-compare-v1',
  homeEligibility: 'home-eligibility-v1',
  taxBenefit: 'tax-benefit-v1',
  debtConsolidation: 'debt-consolidation-v1',
  emiVsRent: 'emi-vs-rent-v1',
  stepUp: 'step-up-v1',
  healthCover: 'health-cover-v1',
  hlv: 'hlv-v1',
  motor: 'motor-idv-ncb-v1',
  gstFee: 'gst-fee-v1',
} as const;

// ------------------------------------------------------------------ view spec
export type Metric =
  | { kind: 'money'; minor: number }
  | { kind: 'percentBps'; bps: number }
  | { kind: 'months'; n: number }
  | { kind: 'number'; n: number; suffix?: string }
  | { kind: 'text'; text: string };
export interface Stat {
  label: string;
  value: Metric;
}
export interface ChartSpec {
  type: 'bar' | 'line' | 'area';
  title: string;
  xKey: string;
  series: { key: string; label: string }[];
  data: Record<string, number | string>[];
  /** Series values are paise (formatted as money) */
  money: boolean;
}
export interface TableSpec {
  title: string;
  columns: { key: string; label: string; money?: boolean }[];
  rows: Record<string, number | string>[];
}
export interface ViewSpec {
  headline: Stat;
  stats: Stat[];
  /** Highlighted plain-language takeaway (never a recommendation to buy a product). */
  verdict?: string;
  chart?: ChartSpec;
  table?: TableSpec;
}
export interface Wrapped {
  version: string;
  view: ViewSpec;
  assumptions: string[];
  disclaimer: string;
}

const D = (n: number | Decimal | string): Decimal => new Decimal(n);
const round = (d: Decimal): number => d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
const floor = (d: Decimal): number => d.toDecimalPlaces(0, Decimal.ROUND_DOWN).toNumber();
const ceil = (d: Decimal): number => d.toDecimalPlaces(0, Decimal.ROUND_UP).toNumber();
const money = (minor: number): Metric => ({ kind: 'money', minor });
const bpsOf = (amount: number, bps: number): number => round(D(amount).mul(bps).div(10_000));
const monthly = (rateBps: number): Decimal => D(rateBps).div(10_000).div(12);

function rng(name: string, v: number, min: number, max: number): void {
  if (!Number.isInteger(v) || v < min || v > max) throw new RangeError(`${name} out of range`);
}
const MONEY_MAX = LIMITS.maxPrincipalMinor;

/** Pay `emi` monthly on `balance` until cleared (last payment smaller). Returns months, interest and the yearly closing balances. */
function amortise(balance: number, rateBps: number, emi: number, cap = 1200) {
  const r = monthly(rateBps);
  let b = balance;
  let months = 0;
  let interest = 0;
  while (b > 0 && months < cap) {
    const i = round(D(b).mul(r));
    if (emi <= i && !r.isZero()) throw new RangeError('payment does not cover monthly interest');
    const principal = Math.min(b, emi - i);
    if (principal <= 0) throw new RangeError('payment too low');
    b -= principal;
    interest += i;
    months++;
  }
  return { months, interest, total: balance + interest };
}

/** Outstanding principal and interest still to pay after `paid` EMIs of a standard loan. */
function standing(principal: number, rateBps: number, tenure: number, paid: number) {
  rng('monthsPaid', paid, 0, tenure - 1);
  const s = schedule(principal, rateBps, tenure);
  const outstanding = paid === 0 ? principal : s.rows[paid - 1]!.closingBalanceMinor;
  const remainingInterest = s.rows.slice(paid).reduce((a, r) => a + r.interestMinor, 0);
  return { s, emi: s.emiMinor, outstanding, remainingInterest, remainingMonths: tenure - paid };
}

/** Annualised nominal IRR (monthly IRR x 12) of net disbursal vs. a level EMI stream, in bps. */
export function aprBps(netDisbursedMinor: number, emi: number, months: number): number {
  if (netDisbursedMinor <= 0) throw new RangeError('fees exceed the loan amount');
  let lo = D(0);
  let hi = D(1); // 100% per month is beyond any realistic input
  const pv = (r: Decimal) =>
    r.isZero()
      ? D(emi).mul(months)
      : D(emi)
          .mul(D(1).minus(r.plus(1).pow(-months)))
          .div(r);
  if (pv(lo).lt(netDisbursedMinor)) return 0;
  for (let i = 0; i < 100; i++) {
    const mid = lo.plus(hi).div(2);
    if (pv(mid).gt(netDisbursedMinor)) lo = mid;
    else hi = mid;
  }
  return round(lo.plus(hi).div(2).mul(12).mul(10_000));
}

// ------------------------------------------------------------------ prepayment
export interface PrepaymentIn {
  principalMinor: number;
  rateBps: number;
  tenureMonths: number;
  monthsPaid: number;
  prepaymentMinor: number;
  mode: 'REDUCE_TENURE' | 'REDUCE_EMI';
  prepaymentFeeBps: number;
}
export function prepayment(i: PrepaymentIn) {
  const st = standing(i.principalMinor, i.rateBps, i.tenureMonths, i.monthsPaid);
  if (i.prepaymentMinor < 1 || i.prepaymentMinor > st.outstanding)
    throw new RangeError('part-payment must be between 1 paisa and the outstanding principal');
  const fee = bpsOf(i.prepaymentMinor, i.prepaymentFeeBps);
  const newBalance = st.outstanding - i.prepaymentMinor;
  let newEmi = st.emi;
  let newMonths = st.remainingMonths;
  let newInterest = 0;
  if (newBalance === 0) {
    newEmi = 0;
    newMonths = 0;
  } else if (i.mode === 'REDUCE_TENURE') {
    const a = amortise(newBalance, i.rateBps, st.emi);
    newMonths = a.months;
    newInterest = a.interest;
  } else {
    newEmi = emiMinor(newBalance, i.rateBps, st.remainingMonths);
    newInterest = schedule(newBalance, i.rateBps, st.remainingMonths).totalInterestMinor;
  }
  const interestSaved = st.remainingInterest - newInterest;
  const net = interestSaved - fee;
  const monthsSaved = st.remainingMonths - newMonths;
  const view: ViewSpec = {
    headline: { label: 'Interest saved (before any fee)', value: money(interestSaved) },
    stats: [
      { label: 'Outstanding before part-payment', value: money(st.outstanding) },
      { label: 'Outstanding after part-payment', value: money(newBalance) },
      { label: 'Prepayment fee', value: money(fee) },
      { label: 'Net saving after fee', value: money(net) },
      i.mode === 'REDUCE_TENURE'
        ? { label: 'Months saved', value: { kind: 'months', n: monthsSaved } }
        : { label: 'New EMI', value: money(newEmi) },
      { label: 'Remaining tenure after', value: { kind: 'months', n: newMonths } },
    ],
    verdict:
      net > 0
        ? 'On these inputs the part-payment lowers your total cost.'
        : 'On these inputs the fee outweighs the interest saved.',
    chart: {
      type: 'bar',
      title: 'Remaining interest: continue vs part-pay',
      xKey: 'name',
      money: true,
      series: [{ key: 'interest', label: 'Interest still to pay' }],
      data: [
        { name: 'Continue as is', interest: st.remainingInterest },
        { name: 'After part-payment', interest: newInterest },
      ],
    },
  };
  return {
    version: TOOLS_VERSION.prepayment,
    currentEmiMinor: st.emi,
    outstandingMinor: st.outstanding,
    newEmiMinor: newEmi,
    remainingMonthsBefore: st.remainingMonths,
    remainingMonthsAfter: newMonths,
    interestBeforeMinor: st.remainingInterest,
    interestAfterMinor: newInterest,
    interestSavedMinor: interestSaved,
    feeMinor: fee,
    netSavingMinor: net,
    view,
    assumptions: [
      'Part-payment is made right after the instalment for the month you select; the interest rate is fixed.',
      i.mode === 'REDUCE_TENURE'
        ? 'EMI stays the same and the loan ends sooner.'
        : 'Tenure stays the same and the EMI is recalculated lower.',
      'RBI directions restrict prepayment charges on many floating-rate loans to individuals; enter 0% if that applies to you and confirm with your lender.',
    ],
    disclaimer: DISCLAIMER,
  };
}

// ------------------------------------------------------------------ foreclosure
export interface ForeclosureIn {
  principalMinor: number;
  rateBps: number;
  tenureMonths: number;
  monthsPaid: number;
  foreclosureChargeBps: number;
  floatingRateIndividual: 0 | 1;
  otherChargesMinor: number;
}
export function foreclosure(i: ForeclosureIn, gstBps: number) {
  const st = standing(i.principalMinor, i.rateBps, i.tenureMonths, i.monthsPaid);
  const charge = i.floatingRateIndividual ? 0 : bpsOf(st.outstanding, i.foreclosureChargeBps);
  const gst = bpsOf(charge + i.otherChargesMinor, gstBps);
  const totalCharges = charge + i.otherChargesMinor + gst;
  const toClose = st.outstanding + totalCharges;
  const net = st.remainingInterest - totalCharges;
  const view: ViewSpec = {
    headline: { label: 'Estimated amount to close the loan', value: money(toClose) },
    stats: [
      { label: 'Outstanding principal', value: money(st.outstanding) },
      { label: 'Foreclosure charge', value: money(charge) },
      { label: 'Other charges', value: money(i.otherChargesMinor) },
      { label: `GST on charges (${gstBps / 100}%)`, value: money(gst) },
      { label: 'Interest you would still have paid', value: money(st.remainingInterest) },
      { label: 'Net saving from closing now', value: money(net) },
    ],
    verdict:
      net > 0
        ? 'Closing now costs less than continuing, on these inputs.'
        : 'Charges exceed the interest left to pay, on these inputs.',
    chart: {
      type: 'bar',
      title: 'Cost to continue vs close',
      xKey: 'name',
      money: true,
      series: [{ key: 'cost', label: 'Amount' }],
      data: [
        { name: 'Interest if you continue', cost: st.remainingInterest },
        { name: 'Charges if you close', cost: totalCharges },
      ],
    },
  };
  return {
    version: TOOLS_VERSION.foreclosure,
    outstandingMinor: st.outstanding,
    foreclosureChargeMinor: charge,
    gstMinor: gst,
    totalChargesMinor: totalCharges,
    amountToCloseMinor: toClose,
    remainingInterestMinor: st.remainingInterest,
    netSavingMinor: net,
    view,
    assumptions: [
      'Outstanding principal is taken from the standard amortisation schedule; your lender statement is authoritative and may include accrued interest for the current month.',
      'Charge is applied on the outstanding principal; GST at the configured rate is applied on charges only.',
      'Where the loan is a floating-rate loan to an individual borrower, RBI directions bar foreclosure charges; tick that option and confirm with your lender.',
    ],
    disclaimer: DISCLAIMER,
  };
}

// ------------------------------------------------------------------ comparison
export interface CompareLoanIn {
  label?: string;
  principalMinor: number;
  rateBps: number;
  tenureMonths: number;
  processingFeeBps: number;
  otherFeesMinor: number;
}
export function loanComparison(loans: CompareLoanIn[], gstBps: number) {
  if (loans.length < 2 || loans.length > 3) throw new RangeError('compare 2 or 3 loans');
  const rows = loans.map((l, idx) => {
    const s = schedule(l.principalMinor, l.rateBps, l.tenureMonths);
    const feeBase = bpsOf(l.principalMinor, l.processingFeeBps) + l.otherFeesMinor;
    const gst = bpsOf(feeBase, gstBps);
    const fees = feeBase + gst;
    const net = l.principalMinor - fees;
    return {
      label: l.label?.trim() || `Loan ${String.fromCharCode(65 + idx)}`,
      emiMinor: s.emiMinor,
      interestMinor: s.totalInterestMinor,
      feesMinor: fees,
      totalCostMinor: s.totalInterestMinor + fees,
      totalPaidMinor: s.totalPayableMinor + fees,
      aprBps: aprBps(net, s.emiMinor, l.tenureMonths),
      principalMinor: l.principalMinor,
      tenureMonths: l.tenureMonths,
    };
  });
  const cheapest = rows.reduce((a, b) => (b.totalCostMinor < a.totalCostMinor ? b : a));
  const dearest = rows.reduce((a, b) => (b.totalCostMinor > a.totalCostMinor ? b : a));
  const sameAmount = loans.every((l) => l.principalMinor === loans[0]!.principalMinor);
  const sameTenure = loans.every((l) => l.tenureMonths === loans[0]!.tenureMonths);
  const view: ViewSpec = {
    headline: {
      label: `Lowest total cost: ${cheapest.label}`,
      value: money(cheapest.totalCostMinor),
    },
    stats: [
      {
        label: 'Gap between lowest and highest cost',
        value: money(dearest.totalCostMinor - cheapest.totalCostMinor),
      },
      {
        label: `${cheapest.label} effective rate (APR)`,
        value: { kind: 'percentBps', bps: cheapest.aprBps },
      },
    ],
    verdict:
      sameAmount && sameTenure
        ? undefined
        : 'The loans differ in amount or tenure, so compare total cost and APR together, not EMI alone.',
    chart: {
      type: 'bar',
      title: 'Interest and fees (incl. GST on fees) by loan',
      xKey: 'name',
      money: true,
      series: [
        { key: 'interest', label: 'Interest' },
        { key: 'fees', label: 'Fees and GST' },
      ],
      data: rows.map((r) => ({ name: r.label, interest: r.interestMinor, fees: r.feesMinor })),
    },
    table: {
      title: 'Side by side',
      columns: [
        { key: 'label', label: 'Loan' },
        { key: 'emiMinor', label: 'EMI', money: true },
        { key: 'interestMinor', label: 'Interest', money: true },
        { key: 'feesMinor', label: 'Fees + GST', money: true },
        { key: 'totalCostMinor', label: 'Total cost', money: true },
        { key: 'apr', label: 'APR' },
      ],
      rows: rows.map((r) => ({ ...r, apr: `${(r.aprBps / 100).toFixed(2)}%` })),
    },
  };
  return {
    version: TOOLS_VERSION.compare,
    loans: rows,
    cheapestLabel: cheapest.label,
    view,
    assumptions: [
      'Total cost = interest + processing fee + other fees + GST on fees. Principal is excluded because it is repaid.',
      'APR is the annualised internal rate of return of the amount you actually receive (loan minus upfront fees) against the EMIs, i.e. monthly rate x 12; it is not the lender-stated APR in a Key Fact Statement.',
      'Fixed rates; no prepayment; insurance, stamp duty and other third-party charges are not included unless entered as other fees.',
    ],
    disclaimer: DISCLAIMER,
  };
}

// ------------------------------------------------------------------ home loan eligibility
/** RBI loan-to-value ceilings for housing loans (individual borrowers), by loan amount band. Reviewed with the version. */
export const HOME_LTV_BANDS = [
  { upToMinor: 3_000_000_00, ltvBps: 9000 },
  { upToMinor: 7_500_000_00, ltvBps: 8000 },
  { upToMinor: null, ltvBps: 7500 },
] as const;
const HOME_MAX_AGE = 70;
const HOME_MAX_TENURE = 360;

export interface HomeEligibilityIn {
  age: number;
  monthlyIncomeMinor: number;
  coApplicantIncomeMinor: number;
  existingEmiMinor: number;
  foirPercent: number;
  rateBps: number;
  tenureMonths: number;
  propertyValueMinor: number | null;
}
export function ltvFor(loanMinor: number): number {
  for (const b of HOME_LTV_BANDS)
    if (b.upToMinor === null || loanMinor <= b.upToMinor) return b.ltvBps;
  return 7500;
}
export function homeEligibility(i: HomeEligibilityIn) {
  rng('age', i.age, 18, 70);
  const maxTenure = Math.min(HOME_MAX_TENURE, Math.max(0, (HOME_MAX_AGE - i.age) * 12));
  if (maxTenure < 12) throw new RangeError('age leaves under 12 months of tenure');
  const tenure = Math.min(i.tenureMonths, maxTenure);
  const income = i.monthlyIncomeMinor + i.coApplicantIncomeMinor;
  const emiRoom = Math.max(0, floor(D(income).mul(i.foirPercent).div(100)) - i.existingEmiMinor);
  let incomeLoan = 0;
  if (emiRoom > 0) {
    const r = monthly(i.rateBps);
    incomeLoan = r.isZero()
      ? floor(D(emiRoom).mul(tenure))
      : floor(
          D(emiRoom)
            .mul(D(1).minus(r.plus(1).pow(-tenure)))
            .div(r),
        );
  }
  incomeLoan = Math.min(incomeLoan, MONEY_MAX);
  let eligible = incomeLoan;
  let limiting = 'income and existing obligations (FOIR)';
  let ltvCap: number | null = null;
  if (i.propertyValueMinor !== null) {
    // LTV band depends on the loan size; pick the highest band whose cap is consistent with the resulting loan.
    let best = 0;
    for (const b of HOME_LTV_BANDS) {
      const cap = floor(D(i.propertyValueMinor).mul(b.ltvBps).div(10_000));
      const allowed = b.upToMinor === null ? cap : Math.min(cap, b.upToMinor);
      const loan = Math.min(incomeLoan, allowed);
      if (loan <= (b.upToMinor ?? Infinity) && ltvFor(loan) === b.ltvBps && loan > best)
        best = loan;
    }
    ltvCap = best;
    if (best < incomeLoan) {
      eligible = best;
      limiting = 'loan-to-value (LTV) limit on the property';
    }
  }
  if (tenure < i.tenureMonths) limiting += '; tenure shortened because of maximum age at maturity';
  const downPayment =
    i.propertyValueMinor !== null ? Math.max(0, i.propertyValueMinor - eligible) : null;
  const emiAtEligible = eligible > 0 ? emiMinor(eligible, i.rateBps, tenure) : 0;
  const view: ViewSpec = {
    headline: { label: 'Indicative home loan you may be eligible for', value: money(eligible) },
    stats: [
      { label: 'Maximum EMI within FOIR', value: money(emiRoom) },
      { label: 'EMI on that loan', value: money(emiAtEligible) },
      { label: 'Tenure used', value: { kind: 'months', n: tenure } },
      { label: 'Limited by', value: { kind: 'text', text: limiting } },
      ...(downPayment !== null
        ? [{ label: 'Down payment needed', value: money(downPayment) }]
        : []),
    ],
    chart:
      ltvCap !== null
        ? {
            type: 'bar',
            title: 'Income-based limit vs LTV limit',
            xKey: 'name',
            money: true,
            series: [{ key: 'amount', label: 'Loan amount' }],
            data: [
              { name: 'By income (FOIR)', amount: incomeLoan },
              { name: 'By LTV on property', amount: ltvCap },
            ],
          }
        : undefined,
  };
  return {
    version: TOOLS_VERSION.homeEligibility,
    eligibleLoanMinor: eligible,
    incomeBasedLoanMinor: incomeLoan,
    ltvBasedLoanMinor: ltvCap,
    maxEmiMinor: emiRoom,
    emiMinor: emiAtEligible,
    tenureUsedMonths: tenure,
    downPaymentMinor: downPayment,
    limitingFactor: limiting,
    view,
    assumptions: [
      `FOIR of ${i.foirPercent}% is an assumption; lenders apply their own policy and may also look at credit score, employment and property legal checks.`,
      'Co-applicant income is added in full; lenders may count only part of it.',
      `Tenure is capped at ${HOME_MAX_TENURE / 12} years and at age ${HOME_MAX_AGE} at maturity (typical lender ceilings).`,
      'LTV ceilings follow RBI norms for housing loans: 90% up to Rs 30 lakh, 80% above that up to Rs 75 lakh, 75% above Rs 75 lakh. Confirm current norms with your lender.',
      'Fixed interest rate for the full tenure; stamp duty, registration and processing costs are not included in the down payment.',
    ],
    disclaimer: DISCLAIMER,
  };
}

// ------------------------------------------------------------------ income tax benefit (old regime)
export interface TaxConfig {
  year: string;
  cap80cMinor: number;
  cap24bMinor: number;
  cap80eMinor: number | null;
  slabs: { upToMinor: number | null; rateBps: number }[];
  cessBps: number;
  rebate87a: { incomeLimitMinor: number; maxRebateMinor: number };
}
export function slabTax(taxableMinor: number, cfg: TaxConfig): number {
  let remaining = Math.max(0, taxableMinor);
  let prev = 0;
  let tax = D(0);
  for (const s of cfg.slabs) {
    if (remaining <= 0) break;
    const upper = s.upToMinor ?? Number.POSITIVE_INFINITY;
    const width = Math.min(remaining, upper - prev);
    if (width > 0) tax = tax.plus(D(width).mul(s.rateBps).div(10_000));
    remaining -= Math.max(0, width);
    prev = upper;
  }
  let t = round(tax);
  if (taxableMinor <= cfg.rebate87a.incomeLimitMinor)
    t = Math.max(0, t - cfg.rebate87a.maxRebateMinor);
  return round(
    D(t)
      .mul(10_000 + cfg.cessBps)
      .div(10_000),
  );
}
export interface TaxBenefitIn {
  taxableIncomeBeforeMinor: number;
  principalRepaidMinor: number;
  other80cMinor: number;
  homeLoanInterestMinor: number;
  selfOccupied: 0 | 1;
  educationLoanInterestMinor: number;
}
export function taxBenefit(i: TaxBenefitIn, cfg: TaxConfig) {
  const room80c = Math.max(0, cfg.cap80cMinor - i.other80cMinor);
  const d80c = Math.min(i.principalRepaidMinor, room80c);
  // Let-out property: loss from house property is set off up to the same ceiling in this illustration.
  const d24b = Math.min(i.homeLoanInterestMinor, cfg.cap24bMinor);
  const d80e =
    cfg.cap80eMinor === null
      ? i.educationLoanInterestMinor
      : Math.min(i.educationLoanInterestMinor, cfg.cap80eMinor);
  const total = d80c + d24b + d80e;
  const taxableAfter = Math.max(0, i.taxableIncomeBeforeMinor - total);
  const before = slabTax(i.taxableIncomeBeforeMinor, cfg);
  const after = slabTax(taxableAfter, cfg);
  const saving = before - after;
  const view: ViewSpec = {
    headline: { label: 'Estimated yearly tax saving (old regime)', value: money(saving) },
    stats: [
      { label: 'Section 80C deduction (principal)', value: money(d80c) },
      { label: 'Section 24(b) deduction (interest)', value: money(d24b) },
      { label: 'Section 80E deduction (education loan interest)', value: money(d80e) },
      { label: 'Total deductions counted', value: money(total) },
      { label: 'Tax before these deductions', value: money(before) },
      { label: 'Tax after', value: money(after) },
    ],
    verdict:
      i.homeLoanInterestMinor > cfg.cap24bMinor || i.principalRepaidMinor > room80c
        ? 'Some of what you entered exceeds the annual caps, so only the capped amount is counted.'
        : undefined,
    chart: {
      type: 'bar',
      title: 'Tax payable',
      xKey: 'name',
      money: true,
      series: [{ key: 'tax', label: 'Tax incl. cess' }],
      data: [
        { name: 'Before deductions', tax: before },
        { name: 'After deductions', tax: after },
      ],
    },
  };
  return {
    version: TOOLS_VERSION.taxBenefit,
    taxYear: cfg.year,
    deduction80cMinor: d80c,
    deduction24bMinor: d24b,
    deduction80eMinor: d80e,
    totalDeductionMinor: total,
    taxBeforeMinor: before,
    taxAfterMinor: after,
    taxSavingMinor: saving,
    view,
    assumptions: [
      `Uses the old tax regime parameters for ${cfg.year}: 80C cap, 24(b) cap and slabs are configuration and can change with each Finance Act.`,
      'These deductions are not available under the new tax regime; the new regime may suit you better. This tool does not compare regimes.',
      'Surcharge, other deductions, capital gains and the standard deduction are not modelled; enter taxable income after the deductions you already claim.',
      'Section 24(b) cap applies to a self-occupied property; for a let-out property the loss set-off is also limited in this illustration. Pre-construction interest is not modelled.',
      'Section 80E covers interest (not principal) on an education loan for up to 8 years.',
      'This is not tax advice. Consult a qualified tax professional.',
    ],
    disclaimer: DISCLAIMER,
  };
}

// ------------------------------------------------------------------ debt consolidation
export interface DebtIn {
  balanceMinor: number;
  rateBps: number;
  remainingMonths: number;
}
export interface DebtConsolidationIn {
  debts: DebtIn[];
  newRateBps: number;
  newTenureMonths: number;
  processingFeeBps: number;
}
export function debtConsolidation(i: DebtConsolidationIn, gstBps: number) {
  if (i.debts.length < 1 || i.debts.length > 3) throw new RangeError('enter 1 to 3 debts');
  const cur = i.debts.map((d) => schedule(d.balanceMinor, d.rateBps, d.remainingMonths));
  const curEmi = cur.reduce((a, s) => a + s.emiMinor, 0);
  const curTotal = cur.reduce((a, s) => a + s.totalPayableMinor, 0);
  const curInterest = cur.reduce((a, s) => a + s.totalInterestMinor, 0);
  const principal = i.debts.reduce((a, d) => a + d.balanceMinor, 0);
  if (principal > MONEY_MAX) throw new RangeError('combined balance too large');
  const nxt = schedule(principal, i.newRateBps, i.newTenureMonths);
  const feeBase = bpsOf(principal, i.processingFeeBps);
  const fee = feeBase + bpsOf(feeBase, gstBps);
  const newTotal = nxt.totalPayableMinor + fee;
  const saving = curTotal - newTotal;
  const longest = Math.max(...i.debts.map((d) => d.remainingMonths));
  const view: ViewSpec = {
    headline: {
      label: saving >= 0 ? 'Estimated total saving' : 'Estimated extra cost',
      value: money(Math.abs(saving)),
    },
    stats: [
      { label: 'Combined EMI today', value: money(curEmi) },
      { label: 'EMI after consolidation', value: money(nxt.emiMinor) },
      { label: 'Monthly change', value: money(Math.abs(nxt.emiMinor - curEmi)) },
      { label: 'Total interest today', value: money(curInterest) },
      { label: 'Total interest after', value: money(nxt.totalInterestMinor) },
      { label: 'Fees incl. GST', value: money(fee) },
    ],
    verdict:
      saving > 0 && i.newTenureMonths > longest
        ? 'You save on paper, but the longer tenure means you stay in debt longer. Compare total cost, not just the lower EMI.'
        : saving > 0
          ? 'On these inputs consolidating lowers your total cost.'
          : 'On these inputs consolidating does not lower your total cost.',
    chart: {
      type: 'bar',
      title: 'Total payable',
      xKey: 'name',
      money: true,
      series: [{ key: 'total', label: 'Total payable incl. fees' }],
      data: [
        { name: 'Keep separate loans', total: curTotal },
        { name: 'Consolidate', total: newTotal },
      ],
    },
  };
  return {
    version: TOOLS_VERSION.debtConsolidation,
    currentEmiMinor: curEmi,
    newEmiMinor: nxt.emiMinor,
    currentTotalMinor: curTotal,
    newTotalMinor: newTotal,
    feesMinor: fee,
    netSavingMinor: saving,
    view,
    assumptions: [
      'Each existing debt is treated as a fixed-rate loan repaid in equal instalments over its remaining months.',
      'The new loan clears all listed balances exactly; foreclosure charges on existing loans are NOT included.',
      'Fees are charged upfront and paid from your pocket (not added to the loan), with GST on fees at the configured rate.',
    ],
    disclaimer: DISCLAIMER,
  };
}

// ------------------------------------------------------------------ EMI vs rent
export interface EmiVsRentIn {
  propertyPriceMinor: number;
  downPaymentMinor: number;
  loanRateBps: number;
  tenureMonths: number;
  monthlyRentMinor: number;
  rentIncreaseBps: number;
  appreciationBps: number;
  upkeepBpsOfPricePerYear: number;
  investmentReturnBps: number;
  horizonYears: number;
}
export function emiVsRent(i: EmiVsRentIn) {
  if (i.downPaymentMinor >= i.propertyPriceMinor)
    throw new RangeError('down payment must be less than the price');
  if (i.horizonYears * 12 > i.tenureMonths)
    throw new RangeError('horizon cannot exceed the loan tenure');
  const loan = i.propertyPriceMinor - i.downPaymentMinor;
  const s = schedule(loan, i.loanRateBps, i.tenureMonths);
  const upkeepMonthly = D(i.propertyPriceMinor).mul(i.upkeepBpsOfPricePerYear).div(10_000).div(12);
  const gm = D(1).plus(D(i.investmentReturnBps).div(10_000)).pow(D(1).div(12)).minus(1); // monthly equivalent
  let invested = D(i.downPaymentMinor); // renter invests the down payment and any monthly difference
  let rent = D(i.monthlyRentMinor);
  const series: Record<string, number | string>[] = [];
  let breakEven: number | null = null;
  for (let m = 1; m <= i.horizonYears * 12; m++) {
    if (m > 1 && (m - 1) % 12 === 0) rent = rent.mul(D(1).plus(D(i.rentIncreaseBps).div(10_000)));
    const buyOutflow = D(s.rows[m - 1]!.emiMinor).plus(upkeepMonthly);
    invested = invested.mul(gm.plus(1)).plus(buyOutflow.minus(rent)); // negative diff withdraws money
    if (m % 12 === 0) {
      const y = m / 12;
      const value = D(i.propertyPriceMinor).mul(D(1).plus(D(i.appreciationBps).div(10_000)).pow(y));
      const buyWealth = round(value.minus(s.rows[m - 1]!.closingBalanceMinor));
      const rentWealth = round(invested);
      series.push({ year: y, buy: buyWealth, rent: rentWealth });
      if (breakEven === null && buyWealth >= rentWealth) breakEven = y;
    }
  }
  const last = series[series.length - 1]!;
  const buyW = Number(last.buy);
  const rentW = Number(last.rent);
  const view: ViewSpec = {
    headline: {
      label:
        buyW >= rentW
          ? `After ${i.horizonYears} years buying leaves you better off by`
          : `After ${i.horizonYears} years renting leaves you better off by`,
      value: money(Math.abs(buyW - rentW)),
    },
    stats: [
      { label: 'EMI', value: money(s.emiMinor) },
      { label: 'Year-1 rent', value: money(i.monthlyRentMinor) },
      { label: 'Net worth if you buy', value: money(buyW) },
      { label: 'Net worth if you rent and invest', value: money(rentW) },
      {
        label: 'Break-even year',
        value:
          breakEven === null
            ? { kind: 'text', text: 'Not within horizon' }
            : { kind: 'number', n: breakEven, suffix: ' yr' },
      },
    ],
    verdict:
      'This compares two net-worth outcomes under the assumptions listed; the result flips with appreciation and return assumptions, so try several.',
    chart: {
      type: 'line',
      title: 'Net worth over time',
      xKey: 'year',
      money: true,
      series: [
        { key: 'buy', label: 'Buy (property value - loan)' },
        { key: 'rent', label: 'Rent and invest' },
      ],
      data: series,
    },
  };
  return {
    version: TOOLS_VERSION.emiVsRent,
    emiMinor: s.emiMinor,
    buyNetWorthMinor: buyW,
    rentNetWorthMinor: rentW,
    breakEvenYear: breakEven,
    yearly: series,
    view,
    assumptions: [
      'Buying: you pay the down payment now, then EMI plus yearly upkeep (maintenance, property tax) as a share of the price. Net worth = assumed property value minus loan outstanding.',
      'Renting: you invest the same down payment and, each month, the difference between the buy outflow and the rent (a negative difference is withdrawn). Returns are assumed constant and are NOT guaranteed.',
      'Not modelled: income-tax benefits, brokerage and selling costs, stamp duty, taxes on investment gains, and rate changes. Property prices may fall as well as rise.',
      'Rent rises by the percentage entered each year; the loan is fixed-rate.',
    ],
    disclaimer: DISCLAIMER,
  };
}

// ------------------------------------------------------------------ step-up / flexi EMI
export interface StepUpIn {
  principalMinor: number;
  rateBps: number;
  tenureMonths: number;
  stepUpBps: number;
  interestOnlyMonths: number;
}
export function stepUp(i: StepUpIn) {
  rng('interestOnlyMonths', i.interestOnlyMonths, 0, i.tenureMonths - 1);
  const flat = schedule(i.principalMinor, i.rateBps, i.tenureMonths);
  const r = monthly(i.rateBps);
  const g = D(i.stepUpBps).div(10_000);
  const n = i.tenureMonths - i.interestOnlyMonths;
  // PV factor of a unit first-year EMI that grows by g every 12 months, over n months.
  let factor = D(0);
  for (let m = 1; m <= n; m++) {
    factor = factor.plus(
      D(1)
        .plus(g)
        .pow(Math.floor((m - 1) / 12))
        .div(r.plus(1).pow(m)),
    );
  }
  const firstEmi = r.isZero() ? D(i.principalMinor).div(factor) : D(i.principalMinor).div(factor);
  const rows: { month: number; emi: number; balance: number }[] = [];
  let bal = i.principalMinor;
  let interestTotal = 0;
  const yearly: Record<string, number | string>[] = [];
  for (let m = 1; m <= i.tenureMonths; m++) {
    const interest = round(D(bal).mul(r));
    let pay: number;
    if (m <= i.interestOnlyMonths) pay = interest;
    else {
      const k = Math.floor((m - i.interestOnlyMonths - 1) / 12);
      pay = round(firstEmi.mul(D(1).plus(g).pow(k)));
    }
    let principal = pay - interest;
    if (m === i.tenureMonths || principal > bal) {
      principal = bal;
      pay = principal + interest;
    }
    if (principal < 0) throw new RangeError('payment does not cover interest');
    bal -= principal;
    interestTotal += interest;
    rows.push({ month: m, emi: pay, balance: bal });
    if (m === 1 || m % 12 === 1 || m === i.interestOnlyMonths + 1)
      yearly.push({ month: m, emi: pay, regularEmi: flat.emiMinor });
  }
  const view: ViewSpec = {
    headline: {
      label: i.interestOnlyMonths > 0 ? 'First EMI after the interest-only period' : 'Starting EMI',
      value: money(
        Number(yearly.find((y) => Number(y.month) > i.interestOnlyMonths)?.emi ?? rows[0]!.emi),
      ),
    },
    stats: [
      { label: 'Regular EMI (no step-up)', value: money(flat.emiMinor) },
      { label: 'Last EMI', value: money(rows[rows.length - 1]!.emi) },
      { label: 'Total interest (this plan)', value: money(interestTotal) },
      { label: 'Total interest (regular EMI)', value: money(flat.totalInterestMinor) },
      {
        label: 'Extra interest for lower early EMIs',
        value: money(interestTotal - flat.totalInterestMinor),
      },
    ],
    verdict:
      interestTotal > flat.totalInterestMinor
        ? 'A lower starting EMI costs more interest overall than a regular EMI.'
        : 'This plan costs no more interest than a regular EMI on these inputs.',
    chart: {
      type: 'line',
      title: 'EMI by month',
      xKey: 'month',
      money: true,
      series: [
        { key: 'emi', label: 'This plan' },
        { key: 'regularEmi', label: 'Regular EMI' },
      ],
      data: yearly,
    },
  };
  return {
    version: TOOLS_VERSION.stepUp,
    firstEmiMinor: round(firstEmi),
    regularEmiMinor: flat.emiMinor,
    totalInterestMinor: interestTotal,
    regularInterestMinor: flat.totalInterestMinor,
    view,
    assumptions: [
      'Step-up: EMI rises by the percentage entered at the start of every 12-month block after any interest-only period.',
      'Flexi / moratorium: during the interest-only months you pay only the monthly interest; principal does not reduce.',
      'Fixed rate; the last instalment absorbs rounding residue. Lenders may structure step-up or flexi products differently.',
    ],
    disclaimer: DISCLAIMER,
  };
}

// ------------------------------------------------------------------ health cover estimator
export interface HealthModel {
  baseByTierMinor: { metro: number; tier2: number; tier3: number };
  perAdditionalAdultMinor: number;
  perChildMinor: number;
  ageUpliftBps: { fromAge: number; bps: number }[];
  roundToMinor: number;
  maxMinor: number;
}
export interface HealthCoverIn {
  cityTier: 1 | 2 | 3;
  adults: number;
  children: number;
  eldestAge: number;
  employerCoverMinor: number;
}
export function healthCover(i: HealthCoverIn, m: HealthModel) {
  rng('adults', i.adults, 1, 6);
  rng('children', i.children, 0, 6);
  rng('eldestAge', i.eldestAge, 18, 90);
  const base =
    i.cityTier === 1
      ? m.baseByTierMinor.metro
      : i.cityTier === 2
        ? m.baseByTierMinor.tier2
        : m.baseByTierMinor.tier3;
  let need = D(base)
    .plus(D(m.perAdditionalAdultMinor).mul(i.adults - 1))
    .plus(D(m.perChildMinor).mul(i.children));
  const uplift = m.ageUpliftBps
    .filter((u) => i.eldestAge >= u.fromAge)
    .reduce((a, u) => Math.max(a, u.bps), 0);
  need = need.mul(10_000 + uplift).div(10_000);
  const rounded = Math.min(
    m.maxMinor,
    Math.ceil(need.div(m.roundToMinor).toNumber()) * m.roundToMinor,
  );
  const gap = Math.max(0, rounded - i.employerCoverMinor);
  const suggestedBase = Math.min(
    gap,
    Math.max(
      m.roundToMinor,
      Math.ceil(D(rounded).div(2).div(m.roundToMinor).toNumber()) * m.roundToMinor,
    ),
  );
  const topUp = Math.max(0, gap - suggestedBase);
  const view: ViewSpec = {
    headline: { label: 'Rule-of-thumb total health cover to consider', value: money(rounded) },
    stats: [
      { label: 'Less: employer / existing cover', value: money(i.employerCoverMinor) },
      { label: 'Gap to fill', value: money(gap) },
      { label: 'Possible split: base policy', value: money(suggestedBase) },
      { label: 'Possible split: super top-up', value: money(topUp) },
    ],
    verdict:
      'Employer cover usually ends when you leave the job; consider a personal policy for continuity.',
    chart: {
      type: 'bar',
      title: 'Cover plan',
      xKey: 'name',
      money: true,
      series: [{ key: 'amount', label: 'Sum insured' }],
      data: [
        { name: 'Employer / existing', amount: i.employerCoverMinor },
        { name: 'Base policy', amount: suggestedBase },
        { name: 'Super top-up', amount: topUp },
      ],
    },
  };
  return {
    version: TOOLS_VERSION.healthCover,
    suggestedCoverMinor: rounded,
    gapMinor: gap,
    suggestedBaseMinor: suggestedBase,
    suggestedTopUpMinor: topUp,
    view,
    assumptions: [
      'Cover is estimated from city tier, family size and eldest member age using configurable rule-of-thumb amounts; it does not use your medical history.',
      'Medical costs differ by hospital, treatment and city; waiting periods, room-rent limits and exclusions affect what a policy actually pays.',
      'No premium is estimated: premiums depend on insurer underwriting and require an insurer-issued quote.',
    ],
    disclaimer:
      DISCLAIMER + ' Premiums cannot be estimated here; only an insurer-issued quote is valid.',
  };
}

// ------------------------------------------------------------------ HLV (term cover, extended)
export interface HlvIn {
  age: number;
  retirementAge: number;
  annualIncomeMinor: number;
  personalExpensePercent: number;
  incomeGrowthBps: number;
  discountRateBps: number;
  liabilitiesMinor: number;
  goalsMinor: number;
  existingCoverMinor: number;
  savingsMinor: number;
}
export function humanLifeValue(i: HlvIn) {
  if (i.age < 18 || i.age > 70 || i.retirementAge <= i.age || i.retirementAge > 75)
    throw new RangeError('invalid ages');
  const years = i.retirementAge - i.age;
  const net = D(i.annualIncomeMinor)
    .mul(100 - i.personalExpensePercent)
    .div(100);
  const growth = D(1).plus(D(i.incomeGrowthBps).div(10_000));
  const disc = D(1).plus(D(i.discountRateBps).div(10_000));
  let pv = D(0);
  for (let y = 1; y <= years; y++) pv = pv.plus(net.mul(growth.pow(y - 1)).div(disc.pow(y)));
  const hlv = round(pv);
  const need = Math.max(
    0,
    hlv + i.liabilitiesMinor + i.goalsMinor - i.existingCoverMinor - i.savingsMinor,
  );
  const rounded = ceil(D(need));
  const view: ViewSpec = {
    headline: { label: 'Suggested life cover (human life value method)', value: money(rounded) },
    stats: [
      { label: 'Present value of future family-available income', value: money(hlv) },
      { label: 'Add: liabilities and goals', value: money(i.liabilitiesMinor + i.goalsMinor) },
      {
        label: 'Less: existing cover and savings',
        value: money(i.existingCoverMinor + i.savingsMinor),
      },
      { label: 'Years to retirement', value: { kind: 'number', n: years } },
    ],
    verdict:
      'This is more detailed than the simple income-multiple estimate, but it is still only a planning aid.',
    chart: {
      type: 'bar',
      title: 'Build-up of the cover need',
      xKey: 'name',
      money: true,
      series: [{ key: 'amount', label: 'Amount' }],
      data: [
        { name: 'Future income (PV)', amount: hlv },
        { name: 'Liabilities + goals', amount: i.liabilitiesMinor + i.goalsMinor },
        { name: 'Existing cover + savings', amount: i.existingCoverMinor + i.savingsMinor },
        { name: 'Suggested cover', amount: rounded },
      ],
    },
  };
  return {
    version: TOOLS_VERSION.hlv,
    humanLifeValueMinor: hlv,
    suggestedCoverMinor: rounded,
    yearsToRetirement: years,
    view,
    assumptions: [
      'HLV = present value of the part of your income your family would rely on (income less personal expenses), growing at the assumed rate and discounted at the assumed rate, until retirement.',
      'Cover = HLV + liabilities + goals (e.g. children education) - existing cover - liquid savings; the figure is rounded up and floored at zero.',
      'Inflation, taxes and the spouse income are not modelled beyond the rates you enter.',
    ],
    disclaimer:
      DISCLAIMER + ' Premiums cannot be estimated here; only an insurer-issued quote is valid.',
  };
}

// ------------------------------------------------------------------ motor IDV / NCB
export interface MotorModel {
  depreciation: { upToMonths: number; bps: number }[];
  ncb: { claimFreeYears: number; bps: number }[];
}
export interface MotorIn {
  listedPriceMinor: number;
  vehicleAgeMonths: number;
  accessoriesMinor: number;
  claimFreeYears: number;
  ownDamagePremiumMinor: number;
}
export function motorIdv(i: MotorIn, m: MotorModel) {
  const dep = [...m.depreciation].sort((a, b) => a.upToMonths - b.upToMonths);
  const band = dep.find((d) => i.vehicleAgeMonths <= d.upToMonths) ?? dep[dep.length - 1]!;
  const beyond = i.vehicleAgeMonths > dep[dep.length - 1]!.upToMonths;
  const idvVehicle = round(
    D(i.listedPriceMinor)
      .mul(10_000 - band.bps)
      .div(10_000),
  );
  const idv = idvVehicle + i.accessoriesMinor;
  const ncbRow = [...m.ncb]
    .sort((a, b) => b.claimFreeYears - a.claimFreeYears)
    .find((n) => i.claimFreeYears >= n.claimFreeYears);
  const ncbBps = ncbRow?.bps ?? 0;
  const ncbDiscount = bpsOf(i.ownDamagePremiumMinor, ncbBps);
  const view: ViewSpec = {
    headline: { label: 'Indicative IDV (Insured Declared Value)', value: money(idv) },
    stats: [
      { label: 'Depreciation applied', value: { kind: 'percentBps', bps: band.bps } },
      { label: 'Vehicle value after depreciation', value: money(idvVehicle) },
      { label: 'NCB entitlement', value: { kind: 'percentBps', bps: ncbBps } },
      ...(i.ownDamagePremiumMinor > 0
        ? [
            { label: 'NCB discount on your own-damage premium', value: money(ncbDiscount) },
            {
              label: 'Own-damage premium after NCB',
              value: money(i.ownDamagePremiumMinor - ncbDiscount),
            },
          ]
        : []),
    ],
    verdict: beyond
      ? 'For vehicles this old, insurers agree the value with you; the figure above is only a rough guide.'
      : 'Indicative only: the insurer sets the final IDV, and you can usually choose a value within a permitted range.',
  };
  return {
    version: TOOLS_VERSION.motor,
    indicativeIdvMinor: idv,
    depreciationBps: band.bps,
    ncbBps,
    ncbDiscountMinor: ncbDiscount,
    indicative: true,
    view,
    assumptions: [
      'IDV = manufacturer listed selling price minus age-based depreciation, plus accessories. The depreciation table is configurable and indicative.',
      'NCB is a discount on the own-damage premium only, earned for claim-free years, and moves with the policyholder (not the vehicle).',
      'No premium is estimated; enter an own-damage premium from an insurer quote to see the NCB discount on it.',
    ],
    disclaimer:
      DISCLAIMER + ' Premiums cannot be estimated here; only an insurer-issued quote is valid.',
  };
}

// ------------------------------------------------------------------ GST / fee illustration
export interface GstFeeIn {
  loanAmountMinor: number;
  processingFeeBps: number;
  flatFeeMinor: number;
  otherFeesMinor: number;
  feesIncludeGst: 0 | 1;
}
export function gstFee(i: GstFeeIn, gstBps: number) {
  const entered = bpsOf(i.loanAmountMinor, i.processingFeeBps) + i.flatFeeMinor + i.otherFeesMinor;
  let base: number;
  let gst: number;
  if (i.feesIncludeGst) {
    base = round(
      D(entered)
        .mul(10_000)
        .div(10_000 + gstBps),
    );
    gst = entered - base;
  } else {
    base = entered;
    gst = bpsOf(base, gstBps);
  }
  const total = base + gst;
  const net = i.loanAmountMinor - total;
  if (net <= 0) throw new RangeError('fees exceed the loan amount');
  const view: ViewSpec = {
    headline: { label: 'Total upfront fees including GST', value: money(total) },
    stats: [
      { label: 'Fees before GST', value: money(base) },
      { label: `GST (${gstBps / 100}%)`, value: money(gst) },
      { label: 'Amount you receive', value: money(net) },
      {
        label: 'Fees as a share of the loan',
        value: { kind: 'percentBps', bps: round(D(total).mul(10_000).div(i.loanAmountMinor)) },
      },
    ],
    chart: {
      type: 'bar',
      title: 'Where the loan amount goes',
      xKey: 'name',
      money: true,
      series: [{ key: 'amount', label: 'Amount' }],
      data: [
        { name: 'You receive', amount: net },
        { name: 'Fees', amount: base },
        { name: 'GST on fees', amount: gst },
      ],
    },
  };
  return {
    version: TOOLS_VERSION.gstFee,
    feesBeforeGstMinor: base,
    gstMinor: gst,
    totalFeesMinor: total,
    netDisbursedMinor: net,
    view,
    assumptions: [
      `GST is applied at ${gstBps / 100}% on lender fees only; interest on a loan is not charged GST.`,
      'The rate is configuration and may change; your sanction letter / Key Fact Statement shows the actual charges.',
    ],
    disclaimer: DISCLAIMER,
  };
}
