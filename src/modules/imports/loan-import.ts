import { z } from 'zod';
import { bool, empty, int, isHttps, list, optText } from './insurance-import';

/**
 * Wave-1 typed loan columns for the PRODUCTS import kind (all optional, so files written against the
 * original template stay valid), plus flat fee columns: `fee_<kind>_pct` is a decimal percent ("1.5" = 1.50%),
 * `*_minor` columns are integer paise. Category-specific `categoryDetails` and rate slabs are not part of this
 * file: slabs use the RATE_SLABS kind, category details are edited in the admin form.
 */
const MONEY_MAX = 10_000_000_000_000;

export const LOAN_EXTRA_HEADERS = [
  'rateType',
  'benchmark',
  'spreadBps',
  'aprBps',
  'aprMinBps',
  'aprMaxBps',
  'minAge',
  'maxAge',
  'minMonthlyIncomeMinor',
  'employmentTypes',
  'minCreditScore',
  'minWorkExperienceMonths',
  'minBusinessVintageMonths',
  'instant',
  'preApprovedAvailable',
  'digitalProcess',
  'expectedTatHours',
  'maxLtvBps',
  'prepaymentPolicy',
  'foreclosureChargeBps',
  'moratoriumMonths',
  'topUpAvailable',
  'balanceTransferEligible',
  'kfsUrl',
  'sampleAgreementUrl',
  'fee_processing_pct',
  'fee_processing_min_minor',
  'fee_processing_max_minor',
  'fee_prepayment_pct',
  'fee_foreclosure_pct',
  'fee_documentation_flat_minor',
  'fee_late_payment_flat_minor',
  'fee_bounce_flat_minor',
] as const;

/** "1.5" -> 150, "12" -> 1200. Integer maths on the digits; no float. Max 100.00%. */
export function percentToBps(s: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(s.trim());
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  return bps <= 10000 ? bps : null;
}

const pct = z.preprocess(
  (v) => (empty(v) === undefined ? undefined : typeof v === 'string' ? percentToBps(v) : v),
  z
    .number('must be a percent between 0 and 100 with at most 2 decimals, e.g. 1.5')
    .int()
    .min(0)
    .max(10000)
    .optional(),
);
const optHttps = z.preprocess(
  empty,
  z.string().max(500).refine(isHttps, 'must be an https:// URL without credentials').optional(),
);
const enumOf = <T extends [string, ...string[]]>(vals: T) =>
  z.preprocess(empty, z.enum(vals).optional());

export const LOAN_EXTRA_SHAPE = {
  rateType: enumOf(['FIXED', 'FLOATING', 'REDUCING', 'FLAT']),
  benchmark: optText(60),
  spreadBps: int(0, 10000),
  aprBps: int(0, 10000),
  aprMinBps: int(0, 10000),
  aprMaxBps: int(0, 10000),
  minAge: int(18, 100),
  maxAge: int(18, 100),
  minMonthlyIncomeMinor: int(0, MONEY_MAX),
  employmentTypes: list(50),
  minCreditScore: int(300, 900),
  minWorkExperienceMonths: int(0, 600),
  minBusinessVintageMonths: int(0, 600),
  instant: bool,
  preApprovedAvailable: bool,
  digitalProcess: bool,
  expectedTatHours: int(0, 8760),
  maxLtvBps: int(0, 10000),
  prepaymentPolicy: enumOf(['FREE', 'CHARGEABLE', 'LOCK_IN', 'NOT_ALLOWED']),
  foreclosureChargeBps: int(0, 10000),
  moratoriumMonths: int(0, 120),
  topUpAvailable: bool,
  balanceTransferEligible: bool,
  kfsUrl: optHttps,
  sampleAgreementUrl: optHttps,
  fee_processing_pct: pct,
  fee_processing_min_minor: int(0, MONEY_MAX),
  fee_processing_max_minor: int(0, MONEY_MAX),
  fee_prepayment_pct: pct,
  fee_foreclosure_pct: pct,
  fee_documentation_flat_minor: int(0, MONEY_MAX),
  fee_late_payment_flat_minor: int(0, MONEY_MAX),
  fee_bounce_flat_minor: int(0, MONEY_MAX),
};

type Row = Record<string, unknown>;
const n = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** Cross-field problems for a parsed row (mirror of the checks the product service makes on save). */
export function loanExtraProblems(d: Row): string[] {
  const out: string[] = [];
  const pairs: [string, string][] = [
    ['minAge', 'maxAge'],
    ['aprMinBps', 'aprMaxBps'],
    ['fee_processing_min_minor', 'fee_processing_max_minor'],
  ];
  for (const [lo, hi] of pairs) {
    const a = n(d[lo]);
    const b = n(d[hi]);
    if (a !== undefined && b !== undefined && a > b) out.push(`${lo} must be <= ${hi}`);
  }
  if (
    (d.fee_processing_min_minor !== undefined || d.fee_processing_max_minor !== undefined) &&
    d.fee_processing_pct === undefined
  )
    out.push('fee_processing_min_minor / max need fee_processing_pct');
  if (d.rateType === 'FLOATING' && !d.benchmark)
    out.push('benchmark is required when rateType is FLOATING');
  return out;
}

/** True when any wave-1 loan column carries a value (used to reject them on insurance rows). */
export const hasLoanExtras = (d: Row): boolean =>
  LOAN_EXTRA_HEADERS.some((h) => d[h] !== undefined && d[h] !== '');

const LOAN_FIELD_KEYS = LOAN_EXTRA_HEADERS.filter((h) => !h.startsWith('fee_'));

/** Maps parsed import columns to the `loan` + `fees` parts of a product create body. */
export function loanExtraBody(d: Row): { loan: Row; fees: Row[] } {
  const loan: Row = {};
  for (const k of LOAN_FIELD_KEYS) if (d[k] !== undefined) loan[k] = d[k];
  const fees: Row[] = [];
  if (d.fee_processing_pct !== undefined)
    fees.push({
      kind: 'PROCESSING',
      label: 'Processing fee',
      percentBps: d.fee_processing_pct,
      ...(d.fee_processing_min_minor !== undefined ? { minMinor: d.fee_processing_min_minor } : {}),
      ...(d.fee_processing_max_minor !== undefined ? { maxMinor: d.fee_processing_max_minor } : {}),
    });
  if (d.fee_prepayment_pct !== undefined)
    fees.push({ kind: 'PREPAYMENT', label: 'Prepayment charge', percentBps: d.fee_prepayment_pct });
  if (d.fee_foreclosure_pct !== undefined)
    fees.push({
      kind: 'FORECLOSURE',
      label: 'Foreclosure charge',
      percentBps: d.fee_foreclosure_pct,
    });
  if (d.fee_documentation_flat_minor !== undefined)
    fees.push({
      kind: 'DOCUMENTATION',
      label: 'Documentation charge',
      flatMinor: d.fee_documentation_flat_minor,
    });
  if (d.fee_late_payment_flat_minor !== undefined)
    fees.push({
      kind: 'LATE_PAYMENT',
      label: 'Late payment charge',
      flatMinor: d.fee_late_payment_flat_minor,
    });
  if (d.fee_bounce_flat_minor !== undefined)
    fees.push({ kind: 'BOUNCE', label: 'Bounce charge', flatMinor: d.fee_bounce_flat_minor });
  return { loan, fees };
}
