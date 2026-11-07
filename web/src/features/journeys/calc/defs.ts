import { boundsError, DEFAULT_LIMITS, percentToBps, toPaise, type Limits } from './lib';

export type FieldKind = 'money' | 'percent' | 'number' | 'months' | 'int' | 'select';
export interface SelectOption { value: number; label: string; /** sent to the API instead of the number (string enums) */ wire?: string }
export interface FieldSection { id: string; title: string; /** whole section can be switched off (all its fields are then omitted) */ optional?: boolean }
export interface FieldDef {
  key: string; label: string; kind: FieldKind;
  min: number; max: number;
  sliderMin: number; sliderMax: number; step: number;
  defaultValue: number; hint?: string; unit?: string;
  /** Optional fields get an enable checkbox; when off they are omitted from the request. */
  optional?: boolean; optionalLabel?: string;
  options?: SelectOption[]; section?: FieldSection;
}
export type Values = Record<string, number | null>;
export type CalcSlug =
  | 'emi' | 'affordability' | 'balance-transfer' | 'term-cover' | 'repayment-schedule'
  | 'prepayment' | 'foreclosure' | 'loan-comparison' | 'home-loan-eligibility' | 'tax-benefit' | 'debt-consolidation'
  | 'emi-vs-rent' | 'step-up-emi' | 'health-cover' | 'hlv' | 'motor-idv' | 'gst-fee';
export type CalcGroup = 'loans' | 'compare' | 'tax' | 'property' | 'cover';
export type Body = Record<string, unknown>;
export interface BuildResult { body: Body | null; errors: Record<string, string> }

const rupeeMax = (l: Limits) => l.maxPrincipalMinor / 100;
const money = (key: string, label: string, l: Limits, o: Partial<FieldDef> & { defaultValue: number; sliderMax: number; step: number }): FieldDef =>
  ({ key, label, kind: 'money', min: 1, max: rupeeMax(l), sliderMin: 10_000, ...o });
const rate = (key: string, label: string, l: Limits, defaultValue = 10.5): FieldDef =>
  ({ key, label, kind: 'percent', min: 0, max: l.maxRateBps / 100, sliderMin: 1, sliderMax: 30, step: 0.05, defaultValue, unit: '% p.a.' });
const tenure = (key: string, label: string, l: Limits, defaultValue = 60): FieldDef =>
  ({ key, label, kind: 'months', min: 1, max: l.maxTenureMonths, sliderMin: 6, sliderMax: Math.min(360, l.maxTenureMonths), step: 1, defaultValue, unit: 'months' });

export interface CalcDef {
  slug: CalcSlug; path: string; title: string; blurb: string; group: CalcGroup;
  fields: (l: Limits) => FieldDef[];
  build: (v: Values, l: Limits) => BuildResult;
}

/** Generic range check + conversion of UI units to API integers. */
export function convert(fields: FieldDef[], v: Values): { out: Record<string, number | string>; errors: Record<string, string> } {
  const out: Record<string, number | string> = {}; const errors: Record<string, string> = {};
  for (const f of fields) {
    const raw = v[f.key];
    if ((f.optional || f.section?.optional) && (raw === undefined || raw === null)) continue; // disabled optional
    if (f.kind === 'select') {
      const o = f.options?.find((x) => x.value === raw);
      if (!o) errors[f.key] = 'Choose an option'; else out[f.key] = o.wire ?? o.value;
      continue;
    }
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
  const { out: o, errors } = convert(fields, v);
  const out = o as Record<string, number>;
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

const BASE: CalcDef[] = [
  { slug: 'emi', group: 'loans', path: '/calculators/emi', title: 'EMI calculator', blurb: 'Monthly instalment, total interest and total payable for a loan amount, rate and tenure.',
    fields: emiFields, build: (v, l) => finish(emiFields(l), v, emiRename) },
  { slug: 'repayment-schedule', group: 'loans', path: '/calculators/schedule', title: 'Repayment schedule', blurb: 'Month-by-month split of each EMI into principal and interest, with the closing balance.',
    fields: emiFields, build: (v, l) => finish(emiFields(l), v, emiRename) },
  { slug: 'affordability', group: 'loans', path: '/calculators/affordability', title: 'Loan affordability', blurb: 'Estimate the EMI and loan size that fit your income and existing obligations.',
    fields: (l) => affFields(l), build: (v, l) => finish(affFields(l), v, { income: 'monthlyIncomeMinor', existing: 'existingEmiMinor', foir: 'foirPercent', rate: 'rateBps', tenure: 'tenureMonths' }) },
  { slug: 'balance-transfer', group: 'compare', path: '/calculators/balance-transfer', title: 'Balance transfer', blurb: 'Compare staying with your current loan against moving the outstanding balance to a new rate.',
    fields: (l) => btFields(l), build: (v, l) => finish(btFields(l), v, { outstanding: 'outstandingMinor', remaining: 'remainingMonths', currentRate: 'currentRateBps', newRate: 'newRateBps', newTenure: 'newTenureMonths', feeBps: 'processingFeeBps', other: 'otherChargesMinor' }) },
  { slug: 'term-cover', group: 'cover', path: '/calculators/term-cover', title: 'Term cover estimate', blurb: 'A rule-of-thumb estimate of life cover based on income, liabilities and years to retirement. Not a premium quote.',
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

// ------------------------------------------------------------------ E10 calculators (server returns a declarative `view`)
/** Long unit text would overflow the fixed-width unit column at 320px, so it moves into the label ("Fee (% of loan)"). */
const pct = (key: string, label: string, defaultValue: number, max = 30, sliderMax = max, unit = '%'): FieldDef =>
  ({ key, label: unit === '%' ? label : `${label} (${unit})`, kind: 'percent', min: 0, max, sliderMin: 0, sliderMax, step: 0.05, defaultValue, unit: '%' });
const zmoney = (key: string, label: string, l: Limits, defaultValue: number, sliderMax: number, step = 10_000): FieldDef =>
  ({ ...money(key, label, l, { defaultValue, sliderMax, step }), min: 0, sliderMin: 0 });
const intF = (key: string, label: string, min: number, max: number, defaultValue: number, unit: string, sliderMax = max): FieldDef =>
  ({ key, label, kind: 'int', min, max, sliderMin: min, sliderMax, step: 1, defaultValue, unit });
const select = (key: string, label: string, options: SelectOption[], defaultValue: number, hint?: string): FieldDef =>
  ({ key, label, kind: 'select', min: 0, max: 0, sliderMin: 0, sliderMax: 0, step: 1, defaultValue, options, hint });
const YES_NO: SelectOption[] = [{ value: 0, label: 'No' }, { value: 1, label: 'Yes' }];
const inSection = (fields: FieldDef[], section: FieldSection): FieldDef[] => fields.map((f) => ({ ...f, section }));

const mapKeys = (out: Record<string, number | string>, rename: Record<string, string>): Body => {
  const b: Body = {};
  for (const [k, v] of Object.entries(out)) b[rename[k] ?? k] = v;
  return b;
};
const build = (fields: FieldDef[], v: Values, rename: Record<string, string>, post?: (out: Record<string, number | string>, errors: Record<string, string>) => Body | void): BuildResult => {
  const { out, errors } = convert(fields, v);
  const custom = post?.(out, errors);
  if (Object.keys(errors).length) return { body: null, errors };
  return { body: custom ?? mapKeys(out, rename), errors };
};
const n = (x: number | string | undefined) => (typeof x === 'number' ? x : 0);

const loanFieldsBase = (l: Limits): FieldDef[] => [
  money('principal', 'Loan amount', l, { defaultValue: 1_000_000, sliderMax: 20_000_000, step: 10_000 }),
  rate('rate', 'Interest rate', l, 10),
  tenure('tenure', 'Original tenure', l, 120),
  intF('paid', 'EMIs already paid', 0, l.maxTenureMonths - 1, 24, 'months', 360),
];
const loanRename = { principal: 'principalMinor', rate: 'rateBps', tenure: 'tenureMonths', paid: 'monthsPaid' };
const paidCheck = (out: Record<string, number | string>, errors: Record<string, string>) => {
  if (out.paid !== undefined && out.tenure !== undefined && n(out.paid) >= n(out.tenure)) errors.paid = 'Must be fewer than the original tenure';
};

const prepaymentFields = (l: Limits): FieldDef[] => [
  ...loanFieldsBase(l),
  money('amount', 'Part-payment amount', l, { defaultValue: 200_000, sliderMax: 5_000_000, step: 10_000 }),
  select('mode', 'What should the part-payment do?', [{ value: 0, label: 'Reduce tenure (keep the EMI)', wire: 'REDUCE_TENURE' }, { value: 1, label: 'Reduce EMI (keep the tenure)', wire: 'REDUCE_EMI' }], 0),
  pct('fee', 'Prepayment fee', 0, 10, 5, '% of amount'),
];
const foreclosureFields = (l: Limits): FieldDef[] => [
  ...loanFieldsBase(l),
  pct('charge', 'Foreclosure charge', 4, 10, 5, '% of outstanding'),
  select('floating', 'Floating-rate loan to an individual?', YES_NO, 0, 'RBI directions bar foreclosure charges on such loans. Confirm with your lender.'),
  zmoney('other', 'Other closure charges', l, 0, 100_000, 500),
];

const compareSections: FieldSection[] = [{ id: 'a', title: 'Loan A' }, { id: 'b', title: 'Loan B' }, { id: 'c', title: 'Loan C (optional)', optional: true }];
const compareFields = (l: Limits): FieldDef[] => compareSections.flatMap((sec, i) => inSection([
  money(`${sec.id}_principal`, 'Loan amount', l, { defaultValue: 1_000_000, sliderMax: 20_000_000, step: 10_000 }),
  rate(`${sec.id}_rate`, 'Interest rate', l, [10.5, 11, 10][i]),
  tenure(`${sec.id}_tenure`, 'Tenure', l, 60),
  pct(`${sec.id}_fee`, 'Processing fee', [1, 0.5, 2][i]!, 10, 5, '% of loan'),
  zmoney(`${sec.id}_other`, 'Other fees', l, 0, 100_000, 500),
], sec));
const debtSections: FieldSection[] = [{ id: 'd1', title: 'Debt 1' }, { id: 'd2', title: 'Debt 2 (optional)', optional: true }, { id: 'd3', title: 'Debt 3 (optional)', optional: true }];
const debtFields = (l: Limits): FieldDef[] => [
  ...debtSections.flatMap((sec, i) => inSection([
    money(`${sec.id}_balance`, 'Outstanding balance', l, { defaultValue: [300_000, 200_000, 100_000][i]!, sliderMax: 5_000_000, step: 5_000 }),
    rate(`${sec.id}_rate`, 'Interest rate', l, [24, 18, 36][i]),
    tenure(`${sec.id}_months`, 'Remaining months', l, [36, 24, 12][i]),
  ], sec)),
  rate('newRate', 'New loan interest rate', l, 13),
  tenure('newTenure', 'New loan tenure', l, 36),
  pct('fee', 'Processing fee on new loan', 1, 10, 5, '% of loan'),
];
const homeFields = (l: Limits): FieldDef[] => [
  intF('age', 'Your age', 18, 70, 32, 'years', 65),
  money('income', 'Your monthly income', l, { defaultValue: 100_000, sliderMax: 1_000_000, step: 1_000 }),
  zmoney('co', 'Co-applicant monthly income', l, 0, 1_000_000, 1_000),
  zmoney('existing', 'Existing monthly EMIs', l, 0, 500_000, 500),
  { key: 'foir', label: 'Share of income for EMIs (FOIR)', kind: 'number', min: 10, max: 80, sliderMin: 20, sliderMax: 70, step: 1, defaultValue: 50, unit: '%', hint: 'An assumption; lenders set their own limit.' },
  rate('rate', 'Interest rate', l, 8.5),
  tenure('tenure', 'Tenure', l, 240),
  { ...money('property', 'Property value', l, { defaultValue: 8_000_000, sliderMax: 100_000_000, step: 100_000 }), optional: true, optionalLabel: 'I know the property value (applies the loan-to-value limit)' },
];
const taxFields = (l: Limits): FieldDef[] => [
  zmoney('income', 'Annual taxable income before these deductions', l, 1_500_000, 10_000_000, 50_000),
  zmoney('principal', 'Home loan principal repaid this year', l, 150_000, 1_000_000, 5_000),
  zmoney('other80c', 'Other 80C investments (PF, ELSS, LIC...)', l, 0, 300_000, 5_000),
  zmoney('interest', 'Home loan interest paid this year', l, 200_000, 1_000_000, 5_000),
  select('self', 'Self-occupied property?', [{ value: 1, label: 'Yes' }, { value: 0, label: 'No (let out)' }], 1),
  zmoney('edu', 'Education loan interest paid this year', l, 0, 1_000_000, 5_000),
];
const rentFields = (l: Limits): FieldDef[] => [
  money('price', 'Property price', l, { defaultValue: 8_000_000, sliderMax: 100_000_000, step: 100_000 }),
  zmoney('down', 'Down payment', l, 1_600_000, 50_000_000, 50_000),
  rate('rate', 'Home loan rate', l, 8.5),
  tenure('tenure', 'Loan tenure', l, 240),
  money('rent', 'Monthly rent today', l, { defaultValue: 25_000, sliderMax: 300_000, step: 1_000 }),
  pct('rentUp', 'Yearly rent increase', 5, 30, 15, '% a year'),
  pct('appreciation', 'Assumed yearly property price growth', 5, 30, 15, '% a year'),
  pct('upkeep', 'Yearly upkeep (maintenance, property tax)', 1, 10, 5, '% of price'),
  pct('invest', 'Assumed yearly return on money you invest', 8, 30, 15, '% a year'),
  intF('horizon', 'Compare after', 1, 40, 15, 'years', 30),
];
const stepFields = (l: Limits): FieldDef[] => [
  money('principal', 'Loan amount', l, { defaultValue: 2_000_000, sliderMax: 50_000_000, step: 50_000 }),
  rate('rate', 'Interest rate', l, 9),
  tenure('tenure', 'Tenure', l, 180),
  pct('stepUp', 'EMI increase every year (step-up)', 5, 25, 15, '% a year'),
  intF('interestOnly', 'Interest-only months at the start (flexi)', 0, 120, 0, 'months', 36),
];
const healthFields = (l: Limits): FieldDef[] => [
  select('tier', 'Where do you live?', [{ value: 1, label: 'Metro city' }, { value: 2, label: 'Tier-2 city' }, { value: 3, label: 'Smaller town' }], 1),
  intF('adults', 'Adults to cover', 1, 6, 2, ''),
  intF('children', 'Children to cover', 0, 6, 1, ''),
  intF('eldest', 'Age of the eldest member', 18, 90, 35, 'years', 80),
  zmoney('employer', 'Cover you already have (employer or other)', l, 500_000, 10_000_000, 100_000),
];
const hlvFields = (l: Limits): FieldDef[] => [
  intF('age', 'Your age', 18, 70, 30, 'years', 65),
  intF('retirementAge', 'Retirement age', 19, 75, 60, 'years'),
  money('income', 'Annual income', l, { defaultValue: 1_200_000, sliderMax: 10_000_000, step: 50_000 }),
  { key: 'expense', label: 'Share of income you spend on yourself', kind: 'number', min: 0, max: 90, sliderMin: 10, sliderMax: 70, step: 1, defaultValue: 30, unit: '%' },
  pct('growth', 'Assumed yearly income growth', 5, 20, 12, '% a year'),
  pct('discount', 'Assumed discount rate', 7, 20, 12, '% a year'),
  zmoney('liabilities', 'Outstanding liabilities', l, 0, 20_000_000, 50_000),
  zmoney('goals', 'Future goals (children education, marriage)', l, 0, 20_000_000, 50_000),
  zmoney('existing', 'Existing life cover', l, 0, 50_000_000, 50_000),
  zmoney('savings', 'Savings and investments', l, 0, 20_000_000, 50_000),
];
const motorFields = (l: Limits): FieldDef[] => [
  money('price', 'Manufacturer listed selling price', l, { defaultValue: 1_000_000, sliderMax: 10_000_000, step: 10_000 }),
  intF('age', 'Vehicle age', 0, 600, 18, 'months', 120),
  zmoney('accessories', 'Value of accessories', l, 0, 500_000, 1_000),
  intF('ncb', 'Claim-free years', 0, 20, 2, 'years', 10),
  zmoney('od', 'Own-damage premium from your quote (optional)', l, 0, 100_000, 500),
];
const gstFields = (l: Limits): FieldDef[] => [
  money('loan', 'Loan amount', l, { defaultValue: 1_000_000, sliderMax: 20_000_000, step: 10_000 }),
  pct('fee', 'Processing fee', 1, 10, 5, '% of loan'),
  zmoney('flat', 'Flat fees (documentation, login)', l, 0, 50_000, 500),
  zmoney('other', 'Other fees', l, 0, 50_000, 500),
  select('inclusive', 'Do the fees you entered already include GST?', YES_NO, 0),
];

const secRaw = (out: Record<string, number | string>, id: string) => (k: string) => out[`${id}_${k}`];

const EXTRA: CalcDef[] = [
  { slug: 'prepayment', group: 'loans', path: '/calculators/prepayment', title: 'Part-payment calculator', blurb: 'See how much interest you save by paying extra towards a running loan, and whether to cut the tenure or the EMI.',
    fields: prepaymentFields, build: (v, l) => build(prepaymentFields(l), v, { ...loanRename, amount: 'prepaymentMinor', fee: 'prepaymentFeeBps' }, (o, e) => { paidCheck(o, e); }) },
  { slug: 'foreclosure', group: 'loans', path: '/calculators/foreclosure', title: 'Foreclosure cost calculator', blurb: 'Estimate the amount to close a loan early, including charges and GST, against the interest you would still pay.',
    fields: foreclosureFields, build: (v, l) => build(foreclosureFields(l), v, { ...loanRename, charge: 'foreclosureChargeBps', floating: 'floatingRateIndividual', other: 'otherChargesMinor' }, (o, e) => { paidCheck(o, e); }) },
  { slug: 'step-up-emi', group: 'loans', path: '/calculators/step-up-emi', title: 'Step-up and flexi EMI', blurb: 'Start with a lower EMI that grows each year, or pay only interest for the first months, and see the extra interest it costs.',
    fields: stepFields, build: (v, l) => build(stepFields(l), v, { principal: 'principalMinor', rate: 'rateBps', tenure: 'tenureMonths', stepUp: 'stepUpBps', interestOnly: 'interestOnlyMonths' }, (o, e) => { if (o.interestOnly !== undefined && o.tenure !== undefined && n(o.interestOnly) >= n(o.tenure)) e.interestOnly = 'Must be fewer than the tenure'; }) },
  { slug: 'loan-comparison', group: 'compare', path: '/calculators/loan-comparison', title: 'Loan comparison', blurb: 'Compare the total cost, fees and effective rate (APR) of up to three loan offers side by side.',
    fields: compareFields, build: (v, l) => build(compareFields(l), v, {}, (o) => ({ loans: compareSections.map((s) => secRaw(o, s.id)).filter((g) => g('principal') !== undefined).map((g) => ({ principalMinor: g('principal'), rateBps: g('rate'), tenureMonths: g('tenure'), processingFeeBps: g('fee'), otherFeesMinor: g('other') })) })) },
  { slug: 'debt-consolidation', group: 'compare', path: '/calculators/debt-consolidation', title: 'Debt consolidation planner', blurb: 'Check whether combining up to three loans or card balances into one new loan lowers what you pay in total.',
    fields: debtFields, build: (v, l) => build(debtFields(l), v, {}, (o) => ({ debts: debtSections.map((s) => secRaw(o, s.id)).filter((g) => g('balance') !== undefined).map((g) => ({ balanceMinor: g('balance'), rateBps: g('rate'), remainingMonths: g('months') })), newRateBps: o.newRate, newTenureMonths: o.newTenure, processingFeeBps: o.fee })) },
  { slug: 'home-loan-eligibility', group: 'property', path: '/calculators/home-loan-eligibility', title: 'Home loan eligibility', blurb: 'An indicative home loan amount from your income, obligations, age and (optionally) the property value.',
    fields: homeFields, build: (v, l) => build(homeFields(l), v, { age: 'age', income: 'monthlyIncomeMinor', co: 'coApplicantIncomeMinor', existing: 'existingEmiMinor', foir: 'foirPercent', rate: 'rateBps', tenure: 'tenureMonths', property: 'propertyValueMinor' }) },
  { slug: 'emi-vs-rent', group: 'property', path: '/calculators/emi-vs-rent', title: 'EMI vs rent', blurb: 'Compare buying with a home loan against renting and investing the difference, under assumptions you can change.',
    fields: rentFields, build: (v, l) => build(rentFields(l), v, { price: 'propertyPriceMinor', down: 'downPaymentMinor', rate: 'loanRateBps', tenure: 'tenureMonths', rent: 'monthlyRentMinor', rentUp: 'rentIncreaseBps', appreciation: 'appreciationBps', upkeep: 'upkeepBpsOfPricePerYear', invest: 'investmentReturnBps', horizon: 'horizonYears' }, (o, e) => {
      if (o.down !== undefined && o.price !== undefined && n(o.down) >= n(o.price)) e.down = 'Must be less than the property price';
      if (o.horizon !== undefined && o.tenure !== undefined && n(o.horizon) * 12 > n(o.tenure)) e.horizon = 'Cannot be longer than the loan tenure';
    }) },
  { slug: 'tax-benefit', group: 'tax', path: '/calculators/tax-benefit', title: 'Home and education loan tax benefit', blurb: 'Estimate tax saved under sections 80C, 24(b) and 80E in the old tax regime. Caps come from configurable settings.',
    fields: taxFields, build: (v, l) => build(taxFields(l), v, { income: 'taxableIncomeBeforeMinor', principal: 'principalRepaidMinor', other80c: 'other80cMinor', interest: 'homeLoanInterestMinor', self: 'selfOccupied', edu: 'educationLoanInterestMinor' }) },
  { slug: 'gst-fee', group: 'tax', path: '/calculators/gst-fee', title: 'Loan fee and GST illustration', blurb: 'See what upfront fees and GST on them do to the amount you actually receive.',
    fields: gstFields, build: (v, l) => build(gstFields(l), v, { loan: 'loanAmountMinor', fee: 'processingFeeBps', flat: 'flatFeeMinor', other: 'otherFeesMinor', inclusive: 'feesIncludeGst' }) },
  { slug: 'health-cover', group: 'cover', path: '/calculators/health-cover', title: 'Health cover estimator', blurb: 'A rule-of-thumb health insurance cover for your family and city. Not a premium quote.',
    fields: healthFields, build: (v, l) => build(healthFields(l), v, { tier: 'cityTier', adults: 'adults', children: 'children', eldest: 'eldestAge', employer: 'employerCoverMinor' }) },
  { slug: 'hlv', group: 'cover', path: '/calculators/hlv', title: 'Human life value (HLV) calculator', blurb: 'A more detailed life cover estimate: the present value of the income your family would lose, plus liabilities and goals.',
    fields: hlvFields, build: (v, l) => build(hlvFields(l), v, { age: 'age', retirementAge: 'retirementAge', income: 'annualIncomeMinor', expense: 'personalExpensePercent', growth: 'incomeGrowthBps', discount: 'discountRateBps', liabilities: 'liabilitiesMinor', goals: 'goalsMinor', existing: 'existingCoverMinor', savings: 'savingsMinor' }, (o, e) => { if (o.age !== undefined && o.retirementAge !== undefined && n(o.retirementAge) <= n(o.age)) e.retirementAge = 'Retirement age must be greater than your age'; }) },
  { slug: 'motor-idv', group: 'cover', path: '/calculators/motor-idv', title: 'Motor IDV and NCB estimator', blurb: 'An indicative insured declared value from vehicle age, and the no-claim bonus discount on your own-damage premium.',
    fields: motorFields, build: (v, l) => build(motorFields(l), v, { price: 'listedPriceMinor', age: 'vehicleAgeMonths', accessories: 'accessoriesMinor', ncb: 'claimFreeYears', od: 'ownDamagePremiumMinor' }) },
];

export const CALCULATORS: CalcDef[] = [...BASE, ...EXTRA];
export const CALC_GROUP_ORDER: CalcGroup[] = ['loans', 'compare', 'property', 'tax', 'cover'];

/** Optional fields and optional sections start switched off (null) so they are omitted from the request until enabled. */
export const defaultValues = (fields: FieldDef[]): Values => Object.fromEntries(fields.map((f) => [f.key, f.optional || f.section?.optional ? null : f.defaultValue]));
export const calcBySlug = (slug: string) => CALCULATORS.find((c) => c.slug === slug);
export { DEFAULT_LIMITS };
