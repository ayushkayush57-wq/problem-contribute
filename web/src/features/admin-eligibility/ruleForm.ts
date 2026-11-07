import { parseRupees } from '@/features/journeys/eligibility/inputs';

/**
 * Schema-aware editing model for the eligibility rule format v1 (docs/e4-eligibility.md, src/modules/eligibility/engine/rule.schema.ts).
 * The form is generated from RULE_FIELDS; `formToRule` turns the answers into the JSON document and reports per-field
 * errors; the server re-validates everything with the authoritative zod schema.
 */
export type FieldKind = 'int' | 'rupees' | 'percent' | 'multi' | 'tags' | 'bool' | 'text';
export interface RuleField {
  path: string;
  label: string;
  section: string;
  kind: FieldKind;
  options?: { value: string; label: string }[];
  hint?: string;
  min?: number;
  max?: number;
}
export type FormValues = Record<string, string>;

const TIERS = [{ value: 'T1', label: 'Tier 1 (metros)' }, { value: 'T2', label: 'Tier 2' }, { value: 'T3', label: 'Tier 3 and other' }];
const EMP = [{ value: 'SALARIED', label: 'Salaried' }, { value: 'SELF_EMPLOYED_PROFESSIONAL', label: 'Self-employed professional' }, { value: 'SELF_EMPLOYED_BUSINESS', label: 'Self-employed business' }, { value: 'SELF_EMPLOYED', label: 'Any self-employed' }];

export const RULE_FIELDS: RuleField[] = [
  { section: 'Age', path: 'age.min', label: 'Minimum age (years)', kind: 'int', min: 18, max: 100 },
  { section: 'Age', path: 'age.max', label: 'Maximum age at application (years)', kind: 'int', min: 18, max: 100 },
  { section: 'Age', path: 'age.maxAtMaturity', label: 'Maximum age at the last EMI (years)', kind: 'int', min: 18, max: 100, hint: 'Shortens the tenure so the borrower is not older than this at maturity.' },
  { section: 'Income', path: 'income.minMonthlyNetMinor', label: 'Minimum net monthly income (₹)', kind: 'rupees', hint: 'Applies to every city tier unless overridden below.' },
  { section: 'Income', path: 'income.byCityTierMinor.T1', label: 'Minimum monthly income, Tier 1 cities (₹)', kind: 'rupees' },
  { section: 'Income', path: 'income.byCityTierMinor.T2', label: 'Minimum monthly income, Tier 2 cities (₹)', kind: 'rupees' },
  { section: 'Income', path: 'income.byCityTierMinor.T3', label: 'Minimum monthly income, Tier 3 and other (₹)', kind: 'rupees' },
  { section: 'Income', path: 'income.minAnnualTurnoverMinor', label: 'Minimum annual turnover (₹, self-employed)', kind: 'rupees' },
  { section: 'Income', path: 'income.minAnnualProfitMinor', label: 'Minimum annual net profit (₹, self-employed)', kind: 'rupees' },
  { section: 'Income', path: 'income.nearMissBps', label: 'Near-miss tolerance (%)', kind: 'percent', min: 0, max: 30, hint: 'An income this far below the minimum gives “may be eligible” instead of “not eligible”. 0 = strict.' },
  { section: 'Employment', path: 'employment.types', label: 'Employment types accepted', kind: 'multi', options: EMP, hint: 'Leave empty to accept everyone.' },
  { section: 'Employment', path: 'employment.employerCategories', label: 'Employer categories accepted', kind: 'tags', hint: 'Comma separated, e.g. GOVT, MNC, LISTED. Salaried applicants only.' },
  { section: 'Employment', path: 'employment.minWorkExperienceMonths', label: 'Minimum work experience (months)', kind: 'int', min: 0, max: 1200 },
  { section: 'Employment', path: 'employment.minBusinessVintageMonths', label: 'Minimum business vintage (months)', kind: 'int', min: 0, max: 1200 },
  { section: 'Location', path: 'location.cityTiers', label: 'City tiers served', kind: 'multi', options: TIERS },
  { section: 'Location', path: 'location.cities', label: 'Cities served', kind: 'tags', hint: 'Comma separated city names.' },
  { section: 'Location', path: 'location.states', label: 'States served', kind: 'tags', hint: 'Upper-case codes such as KARNATAKA, TAMIL_NADU.' },
  { section: 'Location', path: 'location.pincodePrefixes', label: 'Pincode prefixes served', kind: 'tags', hint: '2 to 6 digits, e.g. 560, 400001.' },
  { section: 'Location', path: 'location.excludedPincodePrefixes', label: 'Pincode prefixes excluded', kind: 'tags' },
  { section: 'Credit score', path: 'credit.minScore', label: 'Minimum credit score', kind: 'int', min: 300, max: 900 },
  { section: 'Credit score', path: 'credit.minScoreBand', label: 'Minimum score band', kind: 'text', hint: 'For example 700-749 or 750+. Used when no minimum score is set.' },
  { section: 'Credit score', path: 'credit.required', label: 'A score is mandatory', kind: 'bool', hint: 'Off: an applicant who did not give a score gets “may be eligible”. On: they are not eligible.' },
  { section: 'Obligations', path: 'obligations.foirBps', label: 'FOIR ceiling (% of income)', kind: 'percent', min: 10, max: 90, hint: 'Existing EMIs plus the new EMI may not exceed this share of net income. Blank = platform default.' },
  { section: 'Property and collateral', path: 'property.maxLtvBps', label: 'Maximum loan-to-value (%)', kind: 'percent', min: 10, max: 100 },
  { section: 'Property and collateral', path: 'property.minValueMinor', label: 'Minimum property value (₹)', kind: 'rupees' },
  { section: 'Property and collateral', path: 'property.propertyTypes', label: 'Property types accepted', kind: 'tags', hint: 'e.g. RESIDENTIAL, COMMERCIAL.' },
  { section: 'Loan limits', path: 'loan.minAmountMinor', label: 'Minimum loan amount (₹)', kind: 'rupees' },
  { section: 'Loan limits', path: 'loan.maxAmountMinor', label: 'Maximum loan amount (₹)', kind: 'rupees' },
  { section: 'Loan limits', path: 'loan.minTenureMonths', label: 'Minimum tenure (months)', kind: 'int', min: 0, max: 1200 },
  { section: 'Loan limits', path: 'loan.maxTenureMonths', label: 'Maximum tenure (months)', kind: 'int', min: 0, max: 1200 },
  { section: 'Segments', path: 'segments.requireAny', label: 'Only for these segments', kind: 'tags', hint: 'e.g. WOMEN, GOVT_EMPLOYEE. The applicant needs at least one.' },
  { section: 'Segments', path: 'segments.exclude', label: 'Not available to these segments', kind: 'tags' },
  { section: 'Notes', path: 'notes', label: 'Internal note about this rule set', kind: 'text' },
];
export const SECTIONS = [...new Set(RULE_FIELDS.map((f) => f.section))];

type Json = Record<string, unknown>;
const getPath = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((a, k) => (a && typeof a === 'object' ? (a as Json)[k] : undefined), o);
function setPath(o: Json, path: string, v: unknown): void {
  const ks = path.split('.');
  let cur = o;
  ks.slice(0, -1).forEach((k) => { cur = (cur[k] ??= {}) as Json; });
  cur[ks[ks.length - 1]!] = v;
}

/** Existing rule document -> form strings. Unknown fields are ignored here (the JSON tab shows everything). */
export function ruleToForm(rule: unknown): FormValues {
  const out: FormValues = {};
  for (const f of RULE_FIELDS) {
    const v = getPath(rule, f.path);
    if (v === undefined || v === null) continue;
    if (f.kind === 'rupees') out[f.path] = String(Number(v) / 100);
    else if (f.kind === 'percent') out[f.path] = String(Number(v) / 100);
    else if (f.kind === 'multi' || f.kind === 'tags') out[f.path] = Array.isArray(v) ? v.join(', ') : '';
    else if (f.kind === 'bool') out[f.path] = v === true ? 'true' : '';
    else out[f.path] = String(v);
  }
  return out;
}

export interface FormResult { rule: Json; errors: Record<string, string> }
/** Form strings -> rule document (format v1). Blank answers are omitted: a missing field is "no restriction". */
export function formToRule(values: FormValues): FormResult {
  const rule: Json = { schemaVersion: 1 };
  const errors: Record<string, string> = {};
  for (const f of RULE_FIELDS) {
    const raw = (values[f.path] ?? '').trim();
    if (raw === '') continue;
    switch (f.kind) {
      case 'int': {
        const n = Number(raw);
        if (!Number.isInteger(n)) errors[f.path] = 'Enter a whole number';
        else if (f.min !== undefined && n < f.min) errors[f.path] = `Minimum is ${f.min}`;
        else if (f.max !== undefined && n > f.max) errors[f.path] = `Maximum is ${f.max}`;
        else setPath(rule, f.path, n);
        break;
      }
      case 'rupees': {
        const r = parseRupees(raw);
        if (r === null) errors[f.path] = 'Enter an amount like 25,000 or 5 lakh';
        else setPath(rule, f.path, r * 100);
        break;
      }
      case 'percent': {
        const n = Number(raw);
        if (!Number.isFinite(n)) errors[f.path] = 'Enter a number';
        else if (f.min !== undefined && n < f.min) errors[f.path] = `Minimum is ${f.min}%`;
        else if (f.max !== undefined && n > f.max) errors[f.path] = `Maximum is ${f.max}%`;
        else setPath(rule, f.path, Math.round(n * 100));
        break;
      }
      case 'multi':
      case 'tags': {
        const items = [...new Set(raw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean))];
        if (items.length) setPath(rule, f.path, items);
        break;
      }
      case 'bool':
        if (raw === 'true') setPath(rule, f.path, true);
        break;
      case 'text':
        setPath(rule, f.path, raw);
        break;
    }
  }
  return { rule, errors };
}

/** Human summary used in the list ("Age 21–60; income ≥ ₹25,000; …"). */
export function summarizeRule(rule: unknown): string {
  const parts: string[] = [];
  const num = (p: string) => getPath(rule, p) as number | undefined;
  const a = [num('age.min'), num('age.max')];
  if (a[0] !== undefined || a[1] !== undefined) parts.push(`age ${a[0] ?? '…'}–${a[1] ?? '…'}`);
  const inc = num('income.minMonthlyNetMinor');
  if (inc !== undefined) parts.push(`income ≥ ₹${new Intl.NumberFormat('en-IN').format(inc / 100)}`);
  if (getPath(rule, 'income.byCityTierMinor')) parts.push('income by city tier');
  if (num('credit.minScore') !== undefined) parts.push(`score ≥ ${num('credit.minScore')}`);
  if (num('obligations.foirBps') !== undefined) parts.push(`FOIR ${num('obligations.foirBps')! / 100}%`);
  if (num('property.maxLtvBps') !== undefined) parts.push(`LTV ≤ ${num('property.maxLtvBps')! / 100}%`);
  const n = RULE_FIELDS.filter((f) => getPath(rule, f.path) !== undefined).length;
  return parts.length ? parts.join('; ') : n ? `${n} criteria` : 'No restrictions';
}
