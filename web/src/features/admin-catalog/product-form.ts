import { bpsToPercentText, commaToList, intOrNull, linesToList, listToLines, paiseToRupeeText, percentToBps, rupeesToPaiseInt } from './convert';
import type { Product, Vertical } from './types';

export interface AttrForm { key: string; kind: 'num' | 'text' | 'bool'; value: string; unit: string; source: string; verifiedAt: string }
export interface LoanForm {
  loanType: string; minAmount: string; maxAmount: string; minRate: string; maxRate: string; apr: string; minTenureMonths: string; maxTenureMonths: string; feeMin: string; feeMax: string;
  otherCharges: string; minAge: string; maxAge: string; employmentTypes: string; minIncome: string; supportedCities: string; repaymentFrequency: string; prepaymentTerms: string; foreclosureTerms: string; eligibilityNotes: string; extra: string;
}
export interface InsuranceForm {
  policyType: string; minCover: string; maxCover: string; minEntryAge: string; maxEntryAge: string; minTermYears: string; maxTermYears: string; premiumFrequencies: string; premiumNote: string;
  waitingPeriodDays: string; copayPercent: string; deductible: string; roomRentLimit: string; exclusions: string; addOns: string; claimProcess: string; renewalTerms: string; extra: string;
}
export interface ProductForm {
  categoryId: string; partnerId: string; name: string; slug: string; summary: string; description: string; benefits: string; sortOrder: string; dataSource: string; lastVerifiedAt: string;
  metaTitle: string; metaDescription: string; disclaimers: string; documentsRequired: string; partnerApplyUrl: string; faqs: { q: string; a: string }[]; attributes: AttrForm[];
  loan: LoanForm; insurance: InsuranceForm;
}

export const emptyLoan = (): LoanForm => ({ loanType: '', minAmount: '', maxAmount: '', minRate: '', maxRate: '', apr: '', minTenureMonths: '', maxTenureMonths: '', feeMin: '', feeMax: '', otherCharges: '', minAge: '', maxAge: '', employmentTypes: '', minIncome: '', supportedCities: '', repaymentFrequency: '', prepaymentTerms: '', foreclosureTerms: '', eligibilityNotes: '', extra: '' });
export const emptyInsurance = (): InsuranceForm => ({ policyType: '', minCover: '', maxCover: '', minEntryAge: '', maxEntryAge: '', minTermYears: '', maxTermYears: '', premiumFrequencies: '', premiumNote: '', waitingPeriodDays: '', copayPercent: '', deductible: '', roomRentLimit: '', exclusions: '', addOns: '', claimProcess: '', renewalTerms: '', extra: '' });
export const emptyProductForm = (): ProductForm => ({ categoryId: '', partnerId: '', name: '', slug: '', summary: '', description: '', benefits: '', sortOrder: '0', dataSource: '', lastVerifiedAt: '', metaTitle: '', metaDescription: '', disclaimers: '', documentsRequired: '', partnerApplyUrl: '', faqs: [], attributes: [], loan: emptyLoan(), insurance: emptyInsurance() });

const s = (v: string | null | undefined) => v ?? '';
const n = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const json = (v: unknown) => (v && typeof v === 'object' && Object.keys(v as object).length ? JSON.stringify(v, null, 2) : '');
const dateOnly = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

export function productToForm(p: Product): ProductForm {
  const f = emptyProductForm();
  Object.assign(f, {
    categoryId: p.categoryId, partnerId: p.partnerId, name: p.name, slug: p.slug, summary: s(p.summary), description: s(p.description), benefits: listToLines(p.benefits), sortOrder: String(p.sortOrder),
    dataSource: s(p.dataSource), lastVerifiedAt: dateOnly(p.lastVerifiedAt), metaTitle: s(p.metaTitle), metaDescription: s(p.metaDescription), disclaimers: listToLines(p.disclaimers),
    documentsRequired: listToLines(p.documentsRequired), partnerApplyUrl: s(p.partnerApplyUrl), faqs: p.faqs.map((x) => ({ ...x })),
    attributes: p.attributes.map((a): AttrForm => a.valueNum !== null ? { key: a.key, kind: 'num', value: a.valueNum, unit: s(a.unit), source: s(a.source), verifiedAt: dateOnly(a.verifiedAt) }
      : a.valueBool !== null ? { key: a.key, kind: 'bool', value: String(a.valueBool), unit: s(a.unit), source: s(a.source), verifiedAt: dateOnly(a.verifiedAt) }
      : { key: a.key, kind: 'text', value: s(a.valueText), unit: s(a.unit), source: s(a.source), verifiedAt: dateOnly(a.verifiedAt) }),
  });
  if (p.loan) {
    const l = p.loan;
    f.loan = { loanType: l.loanType, minAmount: paiseToRupeeText(l.minAmountMinor), maxAmount: paiseToRupeeText(l.maxAmountMinor), minRate: bpsToPercentText(l.minRateBps), maxRate: bpsToPercentText(l.maxRateBps), apr: bpsToPercentText(l.aprBps),
      minTenureMonths: n(l.minTenureMonths), maxTenureMonths: n(l.maxTenureMonths), feeMin: bpsToPercentText(l.processingFeeBpsMin), feeMax: bpsToPercentText(l.processingFeeBpsMax), otherCharges: s(l.otherCharges),
      minAge: n(l.minAge), maxAge: n(l.maxAge), employmentTypes: l.employmentTypes.join(', '), minIncome: paiseToRupeeText(l.minMonthlyIncomeMinor), supportedCities: l.supportedCities.join(', '),
      repaymentFrequency: s(l.repaymentFrequency), prepaymentTerms: s(l.prepaymentTerms), foreclosureTerms: s(l.foreclosureTerms), eligibilityNotes: s(l.eligibilityNotes), extra: json(l.extra) };
  }
  if (p.insurance) {
    const i = p.insurance;
    f.insurance = { policyType: i.policyType, minCover: paiseToRupeeText(i.minCoverMinor), maxCover: paiseToRupeeText(i.maxCoverMinor), minEntryAge: n(i.minEntryAge), maxEntryAge: n(i.maxEntryAge), minTermYears: n(i.minTermYears), maxTermYears: n(i.maxTermYears),
      premiumFrequencies: i.premiumFrequencies.join(', '), premiumNote: s(i.premiumNote), waitingPeriodDays: n(i.waitingPeriodDays), copayPercent: n(i.copayPercent), deductible: paiseToRupeeText(i.deductibleMinor), roomRentLimit: s(i.roomRentLimit),
      exclusions: listToLines(i.exclusions), addOns: i.addOns.length ? JSON.stringify(i.addOns, null, 2) : '', claimProcess: s(i.claimProcess), renewalTerms: s(i.renewalTerms), extra: json(i.extra) };
  }
  return f;
}

export type FieldErrors = Record<string, string>;
const MONEY_MAX = 10_000_000_000_000;

/** Money/percent/int field -> number|null, recording an error on invalid input or out-of-range. */
function num(errs: FieldErrors, path: string, raw: string, conv: (x: string) => number | null, min: number, max: number, label: string): number | null {
  const v = conv(raw);
  if (v === null) return null;
  if (Number.isNaN(v)) { errs[path] = `${label}: enter a valid number`; return null; }
  if (v < min || v > max) { errs[path] = `${label}: out of allowed range`; return null; }
  return v;
}
const money = (e: FieldErrors, p: string, r: string, l: string) => num(e, p, r, rupeesToPaiseInt, 0, MONEY_MAX, l);
const pct = (e: FieldErrors, p: string, r: string, maxBps: number, l: string) => num(e, p, r, percentToBps, 0, maxBps, l);
const int = (e: FieldErrors, p: string, r: string, min: number, max: number, l: string) => num(e, p, r, intOrNull, min, max, l);
function parseJson(e: FieldErrors, path: string, raw: string, kind: 'object' | 'array'): unknown {
  if (!raw.trim()) return kind === 'array' ? [] : {};
  try {
    const v: unknown = JSON.parse(raw);
    if (kind === 'array' ? !Array.isArray(v) : (typeof v !== 'object' || v === null || Array.isArray(v))) throw new Error();
    return v;
  } catch { e[path] = kind === 'array' ? 'Must be a JSON array' : 'Must be a JSON object'; return kind === 'array' ? [] : {}; }
}
const checkList = (e: FieldErrors, path: string, list: string[], maxItems: number, maxLen: number) => {
  if (list.length > maxItems) e[path] = `At most ${maxItems} entries`; else if (list.some((x) => x.length > maxLen)) e[path] = `Each entry must be at most ${maxLen} characters`;
};

export interface BuildResult { payload: Record<string, unknown>; errors: FieldErrors }

/** Builds the API body. Loan/insurance blocks are always sent in full (PATCH overwrites every column). */
export function buildProductPayload(f: ProductForm, vertical: Vertical | null, mode: 'create' | 'update'): BuildResult {
  const e: FieldErrors = {};
  const name = f.name.trim();
  if (name.length < 3 || name.length > 150) e.name = 'Name must be 3 to 150 characters';
  if (f.slug.trim() && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(f.slug.trim())) e.slug = 'Lowercase letters, numbers and single hyphens only';
  if (f.slug.length > 90) e.slug = 'At most 90 characters';
  if (f.summary.length > 400) e.summary = 'At most 400 characters';
  if (f.description.length > 10000) e.description = 'At most 10,000 characters';
  if (f.dataSource.length > 300) e.dataSource = 'At most 300 characters';
  if (f.metaTitle.length > 70) e.metaTitle = 'At most 70 characters';
  if (f.metaDescription.length > 170) e.metaDescription = 'At most 170 characters';
  if (f.partnerApplyUrl.trim() && !/^https:\/\/\S+$/i.test(f.partnerApplyUrl.trim())) e.partnerApplyUrl = 'Must be an https:// URL';
  const sortOrder = int(e, 'sortOrder', f.sortOrder, 0, 100000, 'Sort order');
  const benefits = linesToList(f.benefits); checkList(e, 'benefits', benefits, 30, 300);
  const disclaimers = linesToList(f.disclaimers); checkList(e, 'disclaimers', disclaimers, 20, 300);
  const documentsRequired = linesToList(f.documentsRequired); checkList(e, 'documentsRequired', documentsRequired, 40, 300);
  if (f.lastVerifiedAt && Number.isNaN(new Date(f.lastVerifiedAt).getTime())) e.lastVerifiedAt = 'Invalid date';

  const faqs = f.faqs.map((x, i) => {
    const q = x.q.trim(); const a = x.a.trim();
    if (q.length < 3 || q.length > 300) e[`faqs.${i}.q`] = 'Question must be 3 to 300 characters';
    if (a.length < 3 || a.length > 3000) e[`faqs.${i}.a`] = 'Answer must be 3 to 3000 characters';
    return { q, a };
  });
  if (faqs.length > 30) e.faqs = 'At most 30 FAQs';

  const seen = new Set<string>();
  const attributes = f.attributes.map((a, i) => {
    const key = a.key.trim();
    if (!/^[a-z][a-z0-9_]{1,50}$/.test(key)) e[`attributes.${i}.key`] = 'Key: lowercase letters, digits, underscores (2 to 51 chars), starting with a letter';
    else if (seen.has(key)) e[`attributes.${i}.key`] = 'Duplicate key'; else seen.add(key);
    const o: Record<string, unknown> = { key };
    const val = a.value.trim();
    if (val !== '') {
      if (a.kind === 'num') {
        if (!/^-?\d+(\.\d{1,4})?$/.test(val)) e[`attributes.${i}.value`] = 'Number with up to 4 decimals'; else o.valueNum = Number(val);
      } else if (a.kind === 'bool') o.valueBool = val === 'true';
      else { if (val.length > 500) e[`attributes.${i}.value`] = 'At most 500 characters'; o.valueText = val; }
    }
    if (a.unit.trim()) o.unit = a.unit.trim().slice(0, 30);
    if (a.source.trim()) o.source = a.source.trim().slice(0, 300);
    if (a.verifiedAt) o.verifiedAt = new Date(a.verifiedAt).toISOString();
    return o;
  });
  if (attributes.length > 60) e.attributes = 'At most 60 attributes';

  const payload: Record<string, unknown> = {
    name, summary: f.summary.trim(), description: f.description, benefits, sortOrder: sortOrder ?? 0, dataSource: f.dataSource.trim(), metaTitle: f.metaTitle.trim(), metaDescription: f.metaDescription.trim(),
    faqs, disclaimers, documentsRequired, attributes,
  };
  if (f.slug.trim()) payload.slug = f.slug.trim();
  if (f.lastVerifiedAt) payload.lastVerifiedAt = new Date(f.lastVerifiedAt).toISOString();
  if (f.partnerApplyUrl.trim()) payload.partnerApplyUrl = f.partnerApplyUrl.trim();
  // blank optional text is omitted on create; on update the server treats omitted scalars as untouched, so send what the user has.
  if (mode === 'create') for (const k of ['summary', 'description', 'dataSource', 'metaTitle', 'metaDescription'] as const) if (payload[k] === '') delete payload[k];
  if (mode === 'create') { payload.categoryId = f.categoryId; payload.partnerId = f.partnerId; if (!f.categoryId) e.categoryId = 'Select a category'; if (!f.partnerId) e.partnerId = 'Select a partner'; }

  if (vertical === 'LOAN') {
    const l = f.loan; const p = 'loan.';
    const lt = l.loanType.trim(); if (lt.length < 2 || lt.length > 60) e[`${p}loanType`] = 'Loan type must be 2 to 60 characters';
    const cities = commaToList(l.supportedCities); checkList(e, `${p}supportedCities`, cities, 200, 300);
    const emp = commaToList(l.employmentTypes); checkList(e, `${p}employmentTypes`, emp, 50, 300);
    const minAmount = money(e, `${p}minAmount`, l.minAmount, 'Min amount'); const maxAmount = money(e, `${p}maxAmount`, l.maxAmount, 'Max amount');
    if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) e[`${p}maxAmount`] = 'Max amount must be at least the min amount';
    const minRate = pct(e, `${p}minRate`, l.minRate, 10000, 'Min rate'); const maxRate = pct(e, `${p}maxRate`, l.maxRate, 10000, 'Max rate');
    if (minRate !== null && maxRate !== null && minRate > maxRate) e[`${p}maxRate`] = 'Max rate must be at least the min rate';
    const minT = int(e, `${p}minTenureMonths`, l.minTenureMonths, 1, 480, 'Min tenure'); const maxT = int(e, `${p}maxTenureMonths`, l.maxTenureMonths, 1, 480, 'Max tenure');
    if (minT !== null && maxT !== null && minT > maxT) e[`${p}maxTenureMonths`] = 'Max tenure must be at least the min tenure';
    const minAge = int(e, `${p}minAge`, l.minAge, 18, 100, 'Min age'); const maxAge = int(e, `${p}maxAge`, l.maxAge, 18, 100, 'Max age');
    if (l.otherCharges.length > 1000) e[`${p}otherCharges`] = 'At most 1000 characters';
    for (const k of ['prepaymentTerms', 'foreclosureTerms', 'eligibilityNotes'] as const) if (l[k].length > 2000) e[`${p}${k}`] = 'At most 2000 characters';
    if (l.repaymentFrequency.length > 100) e[`${p}repaymentFrequency`] = 'At most 100 characters';
    payload.loan = {
      loanType: lt, minAmountMinor: minAmount, maxAmountMinor: maxAmount, minRateBps: minRate, maxRateBps: maxRate, aprBps: pct(e, `${p}apr`, l.apr, 10000, 'APR'),
      minTenureMonths: minT, maxTenureMonths: maxT, processingFeeBpsMin: pct(e, `${p}feeMin`, l.feeMin, 2000, 'Min processing fee'), processingFeeBpsMax: pct(e, `${p}feeMax`, l.feeMax, 2000, 'Max processing fee'),
      otherCharges: l.otherCharges, minAge, maxAge, employmentTypes: emp, minMonthlyIncomeMinor: money(e, `${p}minIncome`, l.minIncome, 'Min monthly income'), supportedCities: cities,
      repaymentFrequency: l.repaymentFrequency, prepaymentTerms: l.prepaymentTerms, foreclosureTerms: l.foreclosureTerms, eligibilityNotes: l.eligibilityNotes, extra: parseJson(e, `${p}extra`, l.extra, 'object'),
    };
    stripNulls(payload.loan as Record<string, unknown>);
  } else if (vertical === 'INSURANCE') {
    const i = f.insurance; const p = 'insurance.';
    const pt = i.policyType.trim(); if (pt.length < 2 || pt.length > 60) e[`${p}policyType`] = 'Policy type must be 2 to 60 characters';
    const minCover = money(e, `${p}minCover`, i.minCover, 'Min cover'); const maxCover = money(e, `${p}maxCover`, i.maxCover, 'Max cover');
    if (minCover !== null && maxCover !== null && minCover > maxCover) e[`${p}maxCover`] = 'Max cover must be at least the min cover';
    const exclusions = linesToList(i.exclusions); checkList(e, `${p}exclusions`, exclusions, 100, 300);
    const freq = commaToList(i.premiumFrequencies); checkList(e, `${p}premiumFrequencies`, freq, 12, 300);
    if (i.premiumNote.length > 1000) e[`${p}premiumNote`] = 'At most 1000 characters';
    if (i.roomRentLimit.length > 500) e[`${p}roomRentLimit`] = 'At most 500 characters';
    if (i.claimProcess.length > 3000) e[`${p}claimProcess`] = 'At most 3000 characters';
    if (i.renewalTerms.length > 2000) e[`${p}renewalTerms`] = 'At most 2000 characters';
    payload.insurance = {
      policyType: pt, minCoverMinor: minCover, maxCoverMinor: maxCover, minEntryAge: int(e, `${p}minEntryAge`, i.minEntryAge, 0, 100, 'Min entry age'), maxEntryAge: int(e, `${p}maxEntryAge`, i.maxEntryAge, 0, 100, 'Max entry age'),
      minTermYears: int(e, `${p}minTermYears`, i.minTermYears, 1, 100, 'Min term'), maxTermYears: int(e, `${p}maxTermYears`, i.maxTermYears, 1, 100, 'Max term'), premiumFrequencies: freq, premiumNote: i.premiumNote,
      waitingPeriodDays: int(e, `${p}waitingPeriodDays`, i.waitingPeriodDays, 0, 3650, 'Waiting period'), copayPercent: int(e, `${p}copayPercent`, i.copayPercent, 0, 100, 'Co-pay'),
      deductibleMinor: money(e, `${p}deductible`, i.deductible, 'Deductible'), roomRentLimit: i.roomRentLimit, exclusions, addOns: parseJson(e, `${p}addOns`, i.addOns, 'array'), claimProcess: i.claimProcess, renewalTerms: i.renewalTerms, extra: parseJson(e, `${p}extra`, i.extra, 'object'),
    };
    stripNulls(payload.insurance as Record<string, unknown>);
  }
  return { payload, errors: e };
}

/** Null optionals are dropped from the wire body (the server would reject `null` for typed DTO fields); the PATCH upsert still nulls omitted columns. */
function stripNulls(o: Record<string, unknown>) {
  for (const k of Object.keys(o)) if (o[k] === null || o[k] === '') delete o[k];
}
