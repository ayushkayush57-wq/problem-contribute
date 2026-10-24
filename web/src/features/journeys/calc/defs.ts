import { boundsError, DEFAULT_LIMITS, percentToBps, toPaise, type Limits } from './lib';

export type FieldKind = 'money' | 'percent' | 'number' | 'months' | 'int';
export interface FieldDef {
  key: string; label: string; kind: FieldKind;
  min: number; max: number;
  sliderMin: number; sliderMax: number; step: number;
  defaultValue: number; hint?: string; unit?: string;
  /** Optional fields get an enable checkbox; when off they are omitted from the request. */
  optional?: boolean; optionalLabel?: string;
}
export type Values = Record<string, number | null>;
export type CalcSlug = 'emi' | 'affordability' | 'balance-transfer' | 'term-cover' | 'repayment-schedule';
export interface BuildResult { body: Record<string, number> | null; errors: Record<string, string> }

const rupeeMax = (l: Limits) => l.maxPrincipalMinor / 100;
const money = (key: string, label: string, l: Limits, o: Partial<FieldDef> & { defaultValue: number; sliderMax: number; step: number }): FieldDef =>
  ({ key, label, kind: 'money', min: 1, max: rupeeMax(l), sliderMin: 10_000, ...o });
const rate = (key: string, label: string, l: Limits, defaultValue = 10.5): FieldDef =>
  ({ key, label, kind: 'percent', min: 0, max: l.maxRateBps / 100, sliderMin: 1, sliderMax: 30, step: 0.05, defaultValue, unit: '% p.a.' });
const tenure = (key: string, label: string, l: Limits, defaultValue = 60): FieldDef =>
  ({ key, label, kind: 'months', min: 1, max: l.maxTenureMonths, sliderMin: 6, sliderMax: Math.min(360, l.maxTenureMonths), step: 1, defaultValue, unit: 'months' });

export interface CalcDef {
  slug: CalcSlug; path: string; title: string; blurb: string;
  fields: (l: Limits) => FieldDef[];
  build: (v: Values, l: Limits) => BuildResult;
}

/** Generic range check + conversion of UI units to API integers. */
export function convert(fields: FieldDef[], v: Values): { out: Record<string, number>; errors: Record<string, string> } {
  const out: Record<string, number> = {}; const errors: Record<string, string> = {};
  for (const f of fields) {
    const raw = v[f.key];
    if (f.optional && (raw === undefined || raw === null)) continue; // disabled optional
    const e = boundsError(raw, f.min, f.max, f.kind === 'percent' || f.key === 'foir' ? '%' : '');
    if (e) { errors[f.key] = e; continue; }
    const n = raw as number;
    if (f.kind === 'money') { const p = toPaise(n); if (p === null) errors[f.key] = 'Enter a valid amount'; else out[f.key] = p; }
    else if (f.kind === 'percent') { const b = percentToBps(n); if (b === null) errors[f.key] = 'Enter a valid rate'; else out[f.key] = b; }
    else if (f.kind === 'number') out[f.key] = n;
    else if (!Number.isInteger(n)) errors[f.key] = 'Enter a whole number';
    else out[f.key] = n;
  }
  return { out, errors };
}

const finish = (fields: FieldDef[], v: Values, rename: Record<string, string>, extra?: (out: Record<string, number>, errors: Record<string, string>) => void): BuildResult => {
  const { out, errors } = convert(fields, v);
  const body: Record<string, number> = {};
  for (const [k, val] of Object.entries(out)) body[rename[k] ?? k] = val;
  extra?.(out, errors);
  return Object.keys(errors).length ? { body: null, errors } : { body, errors };
};

const emiFields = (l: Limits) => [
  money('principal', 'Loan amount', l, { defaultValue: 500_000, sliderMax: 10_000_000, step: 10_000 }),
  rate('rate', 'Interest rate', l),
  tenure('tenure', 'Tenure', l),
];
const emiRename = { principal: 'principalMinor', rate: 'rateBps', tenure: 'tenureMonths' };

export const CALCULATORS: CalcDef[] = [
  { slug: 'emi', path: '/calculators/emi', title: 'EMI calculator', blurb: 'Monthly instalment, total interest and total payable for a loan amount, rate and tenure.',
    fields: emiFields, build: (v, l) => finish(emiFields(l), v, emiRename) },
  { slug: 'repayment-schedule', path: '/calculators/schedule', title: 'Repayment schedule', blurb: 'Month-by-month split of each EMI into principal and interest, with the closing balance.',
    fields: emiFields, build: (v, l) => finish(emiFields(l), v, emiRename) },
  { slug: 'affordability', path: '/calculators/affordability', title: 'Loan affordability', blurb: 'Estimate the EMI and loan size that fit your income and existing obligations.',
    fields: (l) => affFields(l), build: (v, l) => finish(affFields(l), v, { income: 'monthlyIncomeMinor', existing: 'existingEmiMinor', foir: 'foirPercent', rate: 'rateBps', tenure: 'tenureMonths' }) },
  { slug: 'balance-transfer', path: '/calculators/balance-transfer', title: 'Balance transfer', blurb: 'Compare staying with your current loan against moving the outstanding balance to a new rate.',
    fields: (l) => btFields(l), build: (v, l) => finish(btFields(l), v, { outstanding: 'outstandingMinor', remaining: 'remainingMonths', currentRate: 'currentRateBps', newRate: 'newRateBps', newTenure: 'newTenureMonths', feeBps: 'processingFeeBps', other: 'otherChargesMinor' }) },
  { slug: 'term-cover', path: '/calculators/term-cover', title: 'Term cover estimate', blurb: 'A rule-of-thumb estimate of life cover based on income, liabilities and years to retirement. Not a premium quote.',
    fields: (l) => tcFields(l), build: (v, l) => finish(tcFields(l), v, { annualIncome: 'annualIncomeMinor', liabilities: 'liabilitiesMinor', existingCover: 'existingCoverMinor', savings: 'savingsMinor', multiple: 'incomeMultiple' }, (out, errors) => {
      if (out.age !== undefined && out.retirementAge !== undefined && out.retirementAge <= out.age) errors.retirementAge = 'Retirement age must be greater than your age';
    }) },
];

function affFields(l: Limits): FieldDef[] {
  return [
    money('income', 'Monthly income', l, { defaultValue: 80_000, sliderMax: 1_000_000, step: 1_000 }),
    { ...money('existing', 'Existing monthly EMIs', l, { defaultValue: 0, sliderMax: 500_000, step: 500 }), min: 0, sliderMin: 0 },
    { key: 'foir', label: 'Share of income for EMIs (FOIR)', kind: 'number', min: 1, max: 80, sliderMin: 10, sliderMax: 80, step: 1, defaultValue: 50, unit: '%', hint: 'Lenders set their own limit; this is only an assumption.' },
    rate('rate', 'Interest rate', l),
    tenure('tenure', 'Tenure', l, 120),
  ];
}
function btFields(l: Limits): FieldDef[] {
  return [
    money('outstanding', 'Outstanding principal', l, { defaultValue: 2_000_000, sliderMax: 20_000_000, step: 10_000 }),
    tenure('remaining', 'Remaining tenure', l, 120),
    rate('currentRate', 'Current interest rate', l, 12),
    rate('newRate', 'New interest rate', l, 10),
    { ...tenure('newTenure', 'New tenure', l, 120), optional: true, optionalLabel: 'Use a different tenure for the new loan (otherwise the remaining tenure is used)' },
    { key: 'feeBps', label: 'Processing fee on new loan', kind: 'percent', min: 0, max: 10, sliderMin: 0, sliderMax: 5, step: 0.05, defaultValue: 1, unit: '% of loan' },
    { ...money('other', 'Other transfer charges', l, { defaultValue: 0, sliderMax: 200_000, step: 1_000 }), min: 0, sliderMin: 0 },
  ];
}
function tcFields(l: Limits): FieldDef[] {
  const z = (key: string, label: string, d: number, sliderMax: number): FieldDef => ({ ...money(key, label, l, { defaultValue: d, sliderMax, step: 50_000 }), min: 0, sliderMin: 0 });
  return [
    { key: 'age', label: 'Your age', kind: 'int', min: 18, max: 80, sliderMin: 18, sliderMax: 65, step: 1, defaultValue: 30, unit: 'years' },
    { key: 'retirementAge', label: 'Retirement age', kind: 'int', min: 19, max: 75, sliderMin: 40, sliderMax: 75, step: 1, defaultValue: 60, unit: 'years' },
    money('annualIncome', 'Annual income', l, { defaultValue: 1_200_000, sliderMax: 10_000_000, step: 50_000 }),
    z('liabilities', 'Outstanding liabilities', 0, 20_000_000),
    z('existingCover', 'Existing life cover', 0, 50_000_000),
    z('savings', 'Savings and investments', 0, 20_000_000),
    { key: 'multiple', label: 'Income multiple', kind: 'int', min: 1, max: 30, sliderMin: 5, sliderMax: 25, step: 1, defaultValue: 10, unit: '× annual income', hint: 'A common rule of thumb is 10–15×.' },
  ];
}

export const defaultValues = (fields: FieldDef[]): Values => Object.fromEntries(fields.map((f) => [f.key, f.optional ? null : f.defaultValue]));
export const calcBySlug = (slug: string) => CALCULATORS.find((c) => c.slug === slug);
export { DEFAULT_LIMITS };
