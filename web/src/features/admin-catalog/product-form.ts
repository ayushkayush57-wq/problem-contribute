import { bpsToPercentText, commaToList, intOrNull, linesToList, listToLines, paiseToRupeeText, percentToBps, rupeesToPaiseInt } from './convert';
import { allFields, blockToForm, formToBlock, sectionsFor, type FieldValue } from './field-form';
import type { CategoryFieldSchema, FeeKind, InsuranceRider, LoanFee, Product, RateSlab, Vertical } from './types';

export interface AttrForm { key: string; kind: 'num' | 'text' | 'bool'; value: string; unit: string; source: string; verifiedAt: string }
export interface FeeForm { kind: FeeKind; label: string; mode: 'percent' | 'flat'; percent: string; flat: string; min: string; max: string; gst: boolean; appliesWhen: string; platform: boolean }
export interface SlabForm {
  effectiveFrom: string; effectiveTo: string; minScore: string; maxScore: string; minIncome: string; employerCategory: string; minLtv: string; maxLtv: string;
  minAmount: string; maxAmount: string; minTenure: string; maxTenure: string; rate: string; fee: string;
}
export interface RiderForm { key: string; label: string; description: string; optional: boolean; premiumNote: string }
export interface ProductForm {
  categoryId: string; partnerId: string; name: string; slug: string; summary: string; description: string; benefits: string; sortOrder: string; dataSource: string; lastVerifiedAt: string;
  metaTitle: string; metaDescription: string; disclaimers: string; documentsRequired: string; partnerApplyUrl: string; faqs: { q: string; a: string }[]; attributes: AttrForm[];
  /** Typed `loan` / `insurance` columns keyed by field key (rendered from the category field schema). */
  core: Record<string, FieldValue>;
  /** Per-category structured data keyed by field key. */
  details: Record<string, FieldValue>;
  fees: FeeForm[]; slabs: SlabForm[]; riders: RiderForm[];
  /** Untyped `extra` JSON of the block, preserved untouched (no longer edited in the form). */
  extraJson: string;
}

export const emptyFee = (): FeeForm => ({ kind: 'PROCESSING', label: '', mode: 'percent', percent: '', flat: '', min: '', max: '', gst: true, appliesWhen: '', platform: false });
export const emptySlab = (): SlabForm => ({ effectiveFrom: '', effectiveTo: '', minScore: '', maxScore: '', minIncome: '', employerCategory: '', minLtv: '', maxLtv: '', minAmount: '', maxAmount: '', minTenure: '', maxTenure: '', rate: '', fee: '' });
export const emptyRider = (): RiderForm => ({ key: '', label: '', description: '', optional: true, premiumNote: '' });
export const emptyProductForm = (): ProductForm => ({
  categoryId: '', partnerId: '', name: '', slug: '', summary: '', description: '', benefits: '', sortOrder: '0', dataSource: '', lastVerifiedAt: '', metaTitle: '', metaDescription: '', disclaimers: '',
  documentsRequired: '', partnerApplyUrl: '', faqs: [], attributes: [], core: {}, details: {}, fees: [], slabs: [], riders: [], extraJson: '',
});

const s = (v: string | null | undefined) => v ?? '';
const n = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v));
const dateOnly = (iso: string | null) => (iso ? iso.slice(0, 10) : '');

export const feeToForm = (f: LoanFee): FeeForm => ({
  kind: f.kind, label: f.label, mode: f.flatMinor !== null ? 'flat' : 'percent', percent: bpsToPercentText(f.percentBps), flat: paiseToRupeeText(f.flatMinor), min: paiseToRupeeText(f.minMinor), max: paiseToRupeeText(f.maxMinor),
  gst: f.gstApplicable, appliesWhen: s(f.appliesWhen), platform: f.platformFee,
});
export const slabToForm = (x: RateSlab): SlabForm => ({
  effectiveFrom: dateOnly(x.effectiveFrom), effectiveTo: dateOnly(x.effectiveTo), minScore: n(x.minScore), maxScore: n(x.maxScore), minIncome: paiseToRupeeText(x.minIncomeMinor), employerCategory: s(x.employerCategory),
  minLtv: bpsToPercentText(x.minLtvBps), maxLtv: bpsToPercentText(x.maxLtvBps), minAmount: paiseToRupeeText(x.minAmountMinor), maxAmount: paiseToRupeeText(x.maxAmountMinor), minTenure: n(x.minTenureMonths), maxTenure: n(x.maxTenureMonths),
  rate: bpsToPercentText(x.rateBps), fee: bpsToPercentText(x.feeBps),
});
export const riderToForm = (r: InsuranceRider): RiderForm => ({ key: r.key, label: r.label, description: s(r.description), optional: r.optional, premiumNote: s(r.premiumNote) });

/** `schema` is required for products with a loan/insurance block (it defines which columns the form holds). */
export function productToForm(p: Product, schema: CategoryFieldSchema | null): ProductForm {
  const f = emptyProductForm();
  Object.assign(f, {
    categoryId: p.categoryId, partnerId: p.partnerId, name: p.name, slug: p.slug, summary: s(p.summary), description: s(p.description), benefits: listToLines(p.benefits), sortOrder: String(p.sortOrder),
    dataSource: s(p.dataSource), lastVerifiedAt: dateOnly(p.lastVerifiedAt), metaTitle: s(p.metaTitle), metaDescription: s(p.metaDescription), disclaimers: listToLines(p.disclaimers),
    documentsRequired: listToLines(p.documentsRequired), partnerApplyUrl: s(p.partnerApplyUrl), faqs: p.faqs.map((x) => ({ ...x })),
    attributes: p.attributes.map((a): AttrForm => a.valueNum !== null ? { key: a.key, kind: 'num', value: a.valueNum, unit: s(a.unit), source: s(a.source), verifiedAt: dateOnly(a.verifiedAt) }
      : a.valueBool !== null ? { key: a.key, kind: 'bool', value: String(a.valueBool), unit: s(a.unit), source: s(a.source), verifiedAt: dateOnly(a.verifiedAt) }
      : { key: a.key, kind: 'text', value: s(a.valueText), unit: s(a.unit), source: s(a.source), verifiedAt: dateOnly(a.verifiedAt) }),
  });
  const block = p.loan ?? p.insurance;
  if (block && schema) {
    const coreFields = sectionsFor(schema, p.loan ? 'loan' : 'insurance').flatMap((x) => x.fields);
    f.core = blockToForm(coreFields, block as Record<string, unknown>);
    f.details = blockToForm(sectionsFor(schema, 'categoryDetails').flatMap((x) => x.fields), (block.categoryDetails ?? {}) as Record<string, unknown>);
    f.extraJson = block.extra && Object.keys(block.extra).length ? JSON.stringify(block.extra) : '';
  }
  f.fees = (p.loanFees ?? []).map(feeToForm);
  // only the DRAFT rate-card version is editable; live (ACTIVE) and RETIRED versions are history shown read-only
  f.slabs = (p.rateSlabs ?? []).filter((x) => x.status === 'DRAFT').map(slabToForm);
  f.riders = (p.riders ?? []).map(riderToForm);
  return f;
}

/** Form state for a freshly chosen category: empty fields plus the category's default type code. */
export function blankBlocks(schema: CategoryFieldSchema): Pick<ProductForm, 'core' | 'details'> {
  const core = blockToForm(sectionsFor(schema, schema.vertical === 'LOAN' ? 'loan' : 'insurance').flatMap((x) => x.fields), null);
  const typeKey = schema.vertical === 'LOAN' ? 'loanType' : 'policyType';
  if (schema.defaultType && typeKey in core) core[typeKey] = schema.defaultType;
  return { core, details: blockToForm(sectionsFor(schema, 'categoryDetails').flatMap((x) => x.fields), null) };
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
const checkList = (e: FieldErrors, path: string, list: string[], maxItems: number, maxLen: number) => {
  if (list.length > maxItems) e[path] = `At most ${maxItems} entries`; else if (list.some((x) => x.length > maxLen)) e[path] = `Each entry must be at most ${maxLen} characters`;
};
const drop = (o: Record<string, unknown>) => { for (const k of Object.keys(o)) if (o[k] === null || o[k] === undefined) delete o[k]; return o; };

export function buildFees(f: ProductForm, e: FieldErrors): Record<string, unknown>[] {
  return f.fees.map((x, i) => {
    const p = `fees.${i}`;
    const label = x.label.trim();
    if (label.length < 2 || label.length > 120) e[`${p}.label`] = 'Label must be 2 to 120 characters';
    const o: Record<string, unknown> = { kind: x.kind, label, gstApplicable: x.gst, platformFee: x.platform, sortOrder: i };
    if (x.mode === 'flat') {
      const flat = money(e, `${p}.flat`, x.flat, 'Flat amount');
      if (flat === null && !e[`${p}.flat`]) e[`${p}.flat`] = 'Enter an amount (0 for nil)';
      o.flatMinor = flat;
    } else {
      const percent = pct(e, `${p}.percent`, x.percent, 10000, 'Percent');
      if (percent === null && !e[`${p}.percent`]) e[`${p}.percent`] = 'Enter a percent (0 for nil)';
      o.percentBps = percent;
      const mn = money(e, `${p}.min`, x.min, 'Minimum'); const mx = money(e, `${p}.max`, x.max, 'Maximum');
      if (mn !== null && mx !== null && mn > mx) e[`${p}.max`] = 'Maximum must be at least the minimum';
      o.minMinor = mn; o.maxMinor = mx;
    }
    if (x.appliesWhen.trim()) { if (x.appliesWhen.length > 300) e[`${p}.appliesWhen`] = 'At most 300 characters'; o.appliesWhen = x.appliesWhen.trim(); }
    return drop(o);
  });
}

export function buildSlabs(f: ProductForm, e: FieldErrors): Record<string, unknown>[] {
  return f.slabs.map((x, i) => {
    const p = `slabs.${i}`;
    if (!x.effectiveFrom) e[`${p}.effectiveFrom`] = 'Effective-from date is required';
    else if (Number.isNaN(new Date(x.effectiveFrom).getTime())) e[`${p}.effectiveFrom`] = 'Invalid date';
    if (x.effectiveTo && x.effectiveFrom && x.effectiveTo <= x.effectiveFrom) e[`${p}.effectiveTo`] = 'Must be after the effective-from date';
    const rate = pct(e, `${p}.rate`, x.rate, 10000, 'Rate');
    if (rate === null && !e[`${p}.rate`]) e[`${p}.rate`] = 'Rate is required';
    const minScore = int(e, `${p}.minScore`, x.minScore, 300, 900, 'Min score'); const maxScore = int(e, `${p}.maxScore`, x.maxScore, 300, 900, 'Max score');
    if (minScore !== null && maxScore !== null && minScore > maxScore) e[`${p}.maxScore`] = 'Max score must be at least the min score';
    const minLtv = pct(e, `${p}.minLtv`, x.minLtv, 10000, 'Min LTV'); const maxLtv = pct(e, `${p}.maxLtv`, x.maxLtv, 10000, 'Max LTV');
    if (minLtv !== null && maxLtv !== null && minLtv > maxLtv) e[`${p}.maxLtv`] = 'Max LTV must be at least the min LTV';
    const minAmount = money(e, `${p}.minAmount`, x.minAmount, 'Min amount'); const maxAmount = money(e, `${p}.maxAmount`, x.maxAmount, 'Max amount');
    if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) e[`${p}.maxAmount`] = 'Max amount must be at least the min amount';
    const minT = int(e, `${p}.minTenure`, x.minTenure, 1, 480, 'Min tenure'); const maxT = int(e, `${p}.maxTenure`, x.maxTenure, 1, 480, 'Max tenure');
    if (minT !== null && maxT !== null && minT > maxT) e[`${p}.maxTenure`] = 'Max tenure must be at least the min tenure';
    return drop({
      effectiveFrom: x.effectiveFrom ? new Date(x.effectiveFrom).toISOString() : undefined, effectiveTo: x.effectiveTo ? new Date(x.effectiveTo).toISOString() : undefined,
      minScore, maxScore, minIncomeMinor: money(e, `${p}.minIncome`, x.minIncome, 'Min income'), employerCategory: x.employerCategory.trim() || null,
      minLtvBps: minLtv, maxLtvBps: maxLtv, minAmountMinor: minAmount, maxAmountMinor: maxAmount, minTenureMonths: minT, maxTenureMonths: maxT, rateBps: rate, feeBps: pct(e, `${p}.fee`, x.fee, 10000, 'Fee'),
    });
  });
}

export function buildRiders(f: ProductForm, e: FieldErrors): Record<string, unknown>[] {
  const seen = new Set<string>();
  return f.riders.map((x, i) => {
    const p = `riders.${i}`;
    const label = x.label.trim();
    if (label.length < 2 || label.length > 120) e[`${p}.label`] = 'Label must be 2 to 120 characters';
    // key auto-derives from the label when left blank
    const key = (x.key.trim() || label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')).slice(0, 51);
    if (!/^[a-z][a-z0-9_]{1,50}$/.test(key)) e[`${p}.key`] = 'Key: lowercase letters, digits, underscores, starting with a letter';
    else if (seen.has(key)) e[`${p}.key`] = 'Duplicate key'; else seen.add(key);
    return drop({ key, label, description: x.description.trim() || null, optional: x.optional, premiumNote: x.premiumNote.trim() || null, sortOrder: i });
  });
}

export interface BuildResult { payload: Record<string, unknown>; errors: FieldErrors }

/**
 * Builds the API body. The loan/insurance block is always sent in full (PATCH overwrites every column), together with
 * the full fee list (loan), the DRAFT rate slab set (loan) or the rider list (insurance).
 */
export function buildProductPayload(f: ProductForm, vertical: Vertical | null, mode: 'create' | 'update', schema: CategoryFieldSchema | null = null): BuildResult {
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

  if (vertical === 'LOAN' || vertical === 'INSURANCE') {
    const isLoan = vertical === 'LOAN';
    const prefix = isLoan ? 'loan' : 'insurance';
    const typeKey = isLoan ? 'loanType' : 'policyType';
    const coreFields = sectionsFor(schema, prefix).flatMap((x) => x.fields);
    const detailFields = sectionsFor(schema, 'categoryDetails').flatMap((x) => x.fields);
    const block = formToBlock(coreFields, f.core, e, 'core');
    const type = typeof block[typeKey] === 'string' ? (block[typeKey] as string) : '';
    if (type.length < 2 || type.length > 60) e[`core.${typeKey}`] = `${isLoan ? 'Loan' : 'Policy'} type code must be 2 to 60 characters`;
    // cross-field sanity the server also enforces
    const pair = (lo: string, hi: string, label: string) => { const a = block[lo]; const b = block[hi]; if (typeof a === 'number' && typeof b === 'number' && a > b) e[`core.${hi}`] = `${label}: upper value must be at least the lower value`; };
    if (isLoan) {
      pair('minAmountMinor', 'maxAmountMinor', 'Amount'); pair('minRateBps', 'maxRateBps', 'Rate'); pair('aprMinBps', 'aprMaxBps', 'APR'); pair('minTenureMonths', 'maxTenureMonths', 'Tenure'); pair('minAge', 'maxAge', 'Age'); pair('minAgeAtMaturity', 'maxAgeAtMaturity', 'Age at maturity'); pair('processingFeeBpsMin', 'processingFeeBpsMax', 'Processing fee');
    } else {
      pair('minCoverMinor', 'maxCoverMinor', 'Cover'); pair('minEntryAge', 'maxEntryAge', 'Entry age'); pair('minTermYears', 'maxTermYears', 'Term'); pair('idvMinMinor', 'idvMaxMinor', 'IDV');
      if (block.claimSettlementRatioBps !== undefined && (!block.csrYear || !block.csrSource)) e['core.claimSettlementRatioBps'] = 'A claim settlement ratio needs its year and source';
      if (block.premiumFromMinor !== undefined && (!block.premiumSource || !block.premiumAsOf)) e['core.premiumFromMinor'] = 'An indicative premium needs its source and date';
    }
    let extra: unknown = {};
    if (f.extraJson.trim()) { try { extra = JSON.parse(f.extraJson); } catch { extra = {}; } }
    payload[prefix] = { ...block, categoryDetails: formToBlock(detailFields, f.details, e, 'details'), extra };
    if (isLoan) { payload.fees = buildFees(f, e); payload.rateSlabs = buildSlabs(f, e); } else payload.riders = buildRiders(f, e);
  }
  return { payload, errors: e };
}

export { allFields, commaToList };
