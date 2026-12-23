/**
 * REAL loan catalogue: products of real Indian lenders, researched from each lender's official website (rate pages,
 * schedules of charges, MITC/KFS PDFs). One JSON file per product in scripts/real-loans/data/, each with the URL and
 * the fact behind every figure ("sources"), and the date it was checked ("verifiedOn"). Unknown values are null and
 * stay NULL in the database (never 0).
 *
 * These lenders are NOT integrated partners: the product page sends the visitor to the lender's own product page
 * (partnerApplyUrl, through the tracked /go hand-off), and the "send an enquiry" button is hidden because no lead
 * integration exists (see `enquiry` in catalog.public.ts).
 *
 * Idempotent: re-running updates products and lenders in place (fees replaced, a new eligibility-rule version when
 * the rule changed, a rate snapshot when the rate changed). With hideSampleLoans the fictional showcase loans are
 * disabled so the loan pages show real lenders only (showcase insurance is untouched).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { validateCategoryDetails } from '../../src/modules/products/category-schemas';
import { parseRule } from '../../src/modules/eligibility/engine/rule.schema';

export const REAL_LOANS_DIR = join(__dirname, 'data');
export const REAL_LOANS_HASH_KEY = 'catalog.real_loans_hash';

type Num = number | null | undefined;
type Str = string | null | undefined;

interface LenderJson {
  key: string;
  displayName: string;
  legalName: string;
  kind: 'BANK' | 'NBFC' | 'HFC';
  websiteUrl: string;
  customerCarePhone?: Str;
  customerCareEmail?: Str;
  customerCareUrl?: Str;
  grievanceOfficerName?: Str;
  grievanceOfficerEmail?: Str;
  grievanceOfficerPhone?: Str;
  regulatoryId?: Str;
  sources?: string[];
}

interface FeeJson {
  kind: string;
  label: string;
  percent?: Num;
  flatRs?: Num;
  minRs?: Num;
  maxRs?: Num;
  gstApplicable?: boolean | null;
  appliesWhen?: Str;
}

export interface RealLoanJson {
  slug: string;
  name: string;
  category: string;
  loanType: string;
  officialUrl: string;
  lender: LenderJson;
  summary?: Str;
  description?: Str;
  benefits?: string[];
  documentsRequired?: string[];
  faqs?: { q: string; a: string }[];
  amountMin?: Num;
  amountMax?: Num;
  rateMin?: Num;
  rateMax?: Num;
  rateType?: Str;
  benchmark?: Str;
  rateAsOf?: Str;
  tenureMinMonths?: Num;
  tenureMaxMonths?: Num;
  processingFeePctMin?: Num;
  processingFeePctMax?: Num;
  processingFeeMinRs?: Num;
  processingFeeMaxRs?: Num;
  processingFeeText?: Str;
  minAge?: Num;
  maxAge?: Num;
  maxAgeAtMaturity?: Num;
  employmentTypes?: string[];
  employerCategories?: string[];
  minMonthlyIncome?: Num;
  minCreditScore?: Num;
  minWorkExperienceMonths?: Num;
  minBusinessVintageMonths?: Num;
  minAnnualTurnover?: Num;
  maxLtvPct?: Num;
  moratoriumMonths?: Num;
  prepaymentPolicy?: Str;
  foreclosureChargePct?: Num;
  prepaymentTerms?: Str;
  foreclosureTerms?: Str;
  partPaymentRules?: Str;
  otherCharges?: Str;
  repaymentFrequency?: Str;
  eligibilityNotes?: Str;
  segmentFlags?: string[];
  instant?: boolean | null;
  preApprovedAvailable?: boolean | null;
  digitalProcess?: boolean | null;
  expectedTatHours?: Num;
  disbursalHours?: Num;
  topUpAvailable?: boolean | null;
  balanceTransferEligible?: boolean | null;
  kfsUrl?: Str;
  sampleAgreementUrl?: Str;
  fees?: FeeJson[];
  categoryDetails?: Record<string, unknown>;
  sources: { field: string; url: string; fact: string }[];
  verifiedOn: string;
  researchNotes?: Str;
}

// ───────────────────────── conversions ─────────────────────────
const paise = (rs: Num): bigint | null =>
  rs === null || rs === undefined ? null : BigInt(Math.round(rs * 100));
const paiseN = (rs: Num): number | undefined =>
  rs === null || rs === undefined ? undefined : Math.round(rs * 100);
const bps = (pct: Num): number | null =>
  pct === null || pct === undefined ? null : Math.round(pct * 100);
const int = (n: Num): number | null => (n === null || n === undefined ? null : Math.round(n));
const str = (s: Str): string | null => (s && s.trim() ? s.trim() : null);
const bool = (b: boolean | null | undefined): boolean | null => (typeof b === 'boolean' ? b : null);
const https = (u: Str): string | null =>
  u && /^https:\/\/[^\s]+$/.test(u.trim()) ? u.trim() : null;
const pctTxt = (b: number) => (b / 100).toFixed(2).replace(/\.?0+$/, '');
const inr = (rupees: number): string =>
  rupees >= 1_00_00_000
    ? `₹${+(rupees / 1_00_00_000).toFixed(2)} crore`
    : rupees >= 1_00_000
      ? `₹${+(rupees / 1_00_000).toFixed(2)} lakh`
      : `₹${rupees.toLocaleString('en-IN')}`;

/** categoryDetails in the JSON use rupees and percents; the stored form uses paise (…Minor) and bps (…Bps). */
const MONEY_DETAIL_KEYS = new Set([
  'minNetSalaryTier1',
  'minNetSalaryTier2',
  'minAnnualProfit',
  'collateralFreeLimit',
  'collateralThreshold',
  'minOutstanding',
  'maxOutstanding',
]);
function convertDetails(input: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    if (MONEY_DETAIL_KEYS.has(k) && typeof v === 'number') out[`${k}Minor`] = Math.round(v * 100);
    else if (k.endsWith('Pct') && typeof v === 'number')
      out[`${k.slice(0, -3)}Bps`] = Math.round(v * 100);
    else out[k] = v;
  }
  return out;
}

/** JSON field name -> fieldSources key ("<target>:<column>"; colon keys, never dots). */
const SOURCE_KEY: Record<string, string> = {
  amountMin: 'loan:minAmountMinor',
  amountMax: 'loan:maxAmountMinor',
  rateMin: 'loan:minRateBps',
  rateMax: 'loan:maxRateBps',
  rateType: 'loan:rateType',
  benchmark: 'loan:benchmark',
  tenureMinMonths: 'loan:minTenureMonths',
  tenureMaxMonths: 'loan:maxTenureMonths',
  processingFeePctMin: 'loan:processingFeeBpsMin',
  processingFeePctMax: 'loan:processingFeeBpsMax',
  minAge: 'loan:minAge',
  maxAge: 'loan:maxAge',
  maxAgeAtMaturity: 'loan:maxAgeAtMaturity',
  employmentTypes: 'loan:employmentTypes',
  minMonthlyIncome: 'loan:minMonthlyIncomeMinor',
  minCreditScore: 'loan:minCreditScore',
  minWorkExperienceMonths: 'loan:minWorkExperienceMonths',
  minBusinessVintageMonths: 'loan:minBusinessVintageMonths',
  minAnnualTurnover: 'loan:minTurnoverMinor',
  maxLtvPct: 'loan:maxLtvBps',
  moratoriumMonths: 'loan:moratoriumMonths',
  prepaymentPolicy: 'loan:prepaymentPolicy',
  foreclosureChargePct: 'loan:foreclosureChargeBps',
  kfsUrl: 'loan:kfsUrl',
};
function fieldSources(d: RealLoanJson, at: string): Record<string, unknown> {
  const out: Record<string, { url: string; fact: string; year: number; by: string; at: string }[]> =
    {};
  const year = Number(d.verifiedOn.slice(0, 4));
  for (const s of d.sources) {
    if (!https(s.url)) continue;
    const f = s.field.replace(/\./g, ':');
    const key =
      SOURCE_KEY[f] ??
      (f.startsWith('categoryDetails:') ? f : f.includes(':') ? f : `product:${f}`);
    (out[key] ??= []).push({
      url: s.url,
      fact: s.fact,
      year,
      by: 'research (official lender website)',
      at,
    });
  }
  // one entry per key is the documented shape; keep the first, and list the rest as notes on it
  const flat: Record<string, unknown> = {};
  for (const [k, list] of Object.entries(out)) {
    const [first, ...rest] = list;
    flat[k] = rest.length
      ? {
          ...first,
          note: rest
            .map((r) => `${r.fact} (${r.url})`)
            .join(' | ')
            .slice(0, 1000),
        }
      : first;
  }
  return flat;
}

// ───────────────────────── validation ─────────────────────────
const EMPLOYMENT = new Set([
  'SALARIED',
  'SELF_EMPLOYED',
  'SELF_EMPLOYED_PROFESSIONAL',
  'BUSINESS',
  'PENSIONER',
]);
const SEGMENTS = new Set([
  'WOMEN',
  'SALARIED_ONLY',
  'FIRST_TIME_BUYER',
  'GOVT_EMPLOYEE',
  'SENIOR_CITIZEN',
]);
const FEE_KINDS = new Set([
  'PROCESSING',
  'PREPAYMENT',
  'FORECLOSURE',
  'PART_PAYMENT',
  'LATE_PAYMENT',
  'BOUNCE',
  'CONVERSION',
  'STAMP_DUTY',
  'LEGAL',
  'VALUATION',
  'DOCUMENTATION',
  'INSURANCE',
  'CERSAI',
  'OTHER',
]);
const RATE_TYPES = new Set(['FIXED', 'FLOATING', 'REDUCING', 'FLAT']);
const PREPAY = new Set(['FREE', 'CHARGEABLE', 'LOCK_IN', 'NOT_ALLOWED']);

export function loadRealLoans(dir = REAL_LOANS_DIR): {
  items: RealLoanJson[];
  errors: string[];
  hash: string;
} {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const items: RealLoanJson[] = [];
  const errors: string[] = [];
  const h = createHash('sha256');
  for (const f of files) {
    const text = readFileSync(join(dir, f), 'utf8');
    h.update(f).update(text);
    let d: RealLoanJson;
    try {
      d = JSON.parse(text) as RealLoanJson;
    } catch (e) {
      errors.push(`${f}: invalid JSON (${(e as Error).message})`);
      continue;
    }
    const err = (m: string) => errors.push(`${f}: ${m}`);
    if (`${d.slug}.json` !== f) err('slug does not match the file name');
    if (!d.name || !d.category || !d.loanType) err('name, category and loanType are required');
    if (!https(d.officialUrl)) err('officialUrl must be an https URL');
    const l = d.lender;
    if (!l?.key || !l.displayName || !l.legalName || !https(l.websiteUrl))
      err('lender key, names and https websiteUrl are required');
    if (l && !['BANK', 'NBFC', 'HFC'].includes(l.kind))
      err(`lender.kind ${l.kind} is not BANK, NBFC or HFC`);
    if (!Array.isArray(d.sources) || !d.sources.some((s) => https(s.url)))
      err('at least one https source is required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.verifiedOn ?? '')) err('verifiedOn must be YYYY-MM-DD');
    if (d.rateMin == null && d.amountMax == null) err('neither a rate nor an amount was verified');
    if (d.rateMin != null && d.rateMax != null && d.rateMin > d.rateMax) err('rateMin > rateMax');
    if (d.amountMin != null && d.amountMax != null && d.amountMin > d.amountMax)
      err('amountMin > amountMax');
    if (
      d.tenureMinMonths != null &&
      d.tenureMaxMonths != null &&
      d.tenureMinMonths > d.tenureMaxMonths
    )
      err('tenure min > max');
    if (d.rateMin != null && (d.rateMin < 1 || d.rateMin > 60))
      err(`rateMin ${d.rateMin} looks wrong (expects % p.a.)`);
    if (d.rateType && !RATE_TYPES.has(d.rateType)) err(`rateType ${d.rateType}`);
    if (d.prepaymentPolicy && !PREPAY.has(d.prepaymentPolicy))
      err(`prepaymentPolicy ${d.prepaymentPolicy}`);
    for (const e of d.employmentTypes ?? []) if (!EMPLOYMENT.has(e)) err(`employmentTypes: ${e}`);
    for (const s of d.segmentFlags ?? []) if (!SEGMENTS.has(s)) err(`segmentFlags: ${s}`);
    for (const fee of d.fees ?? [])
      if (!FEE_KINDS.has(fee.kind) || !fee.label) err(`fee kind/label: ${fee.kind} ${fee.label}`);
    const det = validateCategoryDetails(d.category, 'LOAN', convertDetails(d.categoryDetails));
    if (!det.ok) err(det.errors.join('; '));
    try {
      ruleFor(d);
    } catch (e) {
      err((e as Error).message);
    }
    items.push(d);
  }
  const slugs = new Set<string>();
  for (const d of items) {
    if (slugs.has(d.slug)) errors.push(`${d.slug}: duplicate slug`);
    slugs.add(d.slug);
  }
  return { items, errors, hash: h.digest('hex') };
}

// ───────────────────────── derived content ─────────────────────────
const partnerPublicId = (key: string) =>
  `prt_real_${key.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`.slice(0, 40);
const productPublicId = (slug: string) =>
  `prd_real_${createHash('sha1').update(slug).digest('hex').slice(0, 12)}`;

function metaTitle(d: RealLoanJson): string {
  const from = d.rateMin != null ? pctTxt(Math.round(d.rateMin * 100)) : null;
  const options = from
    ? [`${d.name}: Rates from ${from}%`, `${d.name} from ${from}%`, d.name]
    : [d.name];
  for (const c of options) if (c.length <= 60) return c;
  return d.name.slice(0, 60);
}

function metaDescription(d: RealLoanJson): string {
  const bits: string[] = [];
  if (d.rateMin != null)
    bits.push(
      d.rateMax != null ? `${d.rateMin}% to ${d.rateMax}% p.a.` : `from ${d.rateMin}% p.a.`,
    );
  if (d.amountMax != null) bits.push(`up to ${inr(d.amountMax)}`);
  const head = `${d.name} by ${d.lender.displayName}${bits.length ? `: ${bits.join(', ')}` : ''}.`;
  const full = `${head} Fees, eligibility and documents, from the lender's website.`;
  return (full.length <= 160 ? full : head).slice(0, 160);
}

function disclaimers(d: RealLoanJson): string[] {
  const on = new Date(`${d.verifiedOn}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return [
    `Rates, fees and terms are taken from ${d.lender.displayName}'s official website as published on ${on} and can change at any time. Check the lender's website and the Key Fact Statement (KFS) before you apply.`,
    `${d.lender.displayName} decides on approval, the final interest rate, amount and tenure after its own credit assessment.`,
    `Fincaploan is not the lender and does not currently have a partnership with ${d.lender.displayName}: applying takes you to the lender's own website. GST applies on fees and charges at the prevailing rate.`,
  ];
}

export function feeRows(d: RealLoanJson): Prisma.LoanProductFeeCreateWithoutProductInput[] {
  const rows: Prisma.LoanProductFeeCreateWithoutProductInput[] = [];
  const explicit = (d.fees ?? []).filter((f) => FEE_KINDS.has(f.kind) && f.label);
  const hasProcessing = explicit.some((f) => f.kind === 'PROCESSING');
  if (
    !hasProcessing &&
    (d.processingFeePctMin != null || d.processingFeeMinRs != null || d.processingFeeMaxRs != null)
  )
    rows.push({
      kind: 'PROCESSING',
      label: 'Processing fee',
      percentBps: bps(d.processingFeePctMax ?? d.processingFeePctMin),
      minMinor: paise(d.processingFeeMinRs),
      maxMinor: paise(d.processingFeeMaxRs),
      gstApplicable: true,
      appliesWhen: str(d.processingFeeText),
      sortOrder: 0,
    });
  for (const f of explicit)
    rows.push({
      kind: f.kind as Prisma.LoanProductFeeCreateWithoutProductInput['kind'],
      label: f.label.slice(0, 200),
      percentBps: bps(f.percent),
      flatMinor: paise(f.flatRs),
      minMinor: paise(f.minRs),
      maxMinor: paise(f.maxRs),
      gstApplicable: f.gstApplicable ?? true,
      appliesWhen: str(f.appliesWhen),
      sortOrder: rows.length,
    });
  return rows;
}

/** Eligibility rule built only from what the lender publishes (no assumed FOIR, score or city lists). */
function ruleFor(d: RealLoanJson): Record<string, unknown> | null {
  const rule: Record<string, unknown> = { schemaVersion: 1 };
  const age: Record<string, number> = {};
  // the engine works with adult applicants (18-100); a lower published minimum (e.g. 16 with a co-applicant) stays on
  // the product page but is not used as a rule bound
  const inRange = (n: Num): n is number => n != null && n >= 18 && n <= 100;
  if (inRange(d.minAge)) age.min = Math.round(d.minAge);
  if (inRange(d.maxAge)) age.max = Math.round(d.maxAge);
  if (inRange(d.maxAgeAtMaturity) && (age.max === undefined || d.maxAgeAtMaturity >= age.max))
    age.maxAtMaturity = Math.round(d.maxAgeAtMaturity);
  if (Object.keys(age).length) rule.age = age;
  const income: Record<string, number> = {};
  if (d.minMonthlyIncome != null) income.minMonthlyNetMinor = paiseN(d.minMonthlyIncome)!;
  if (d.minAnnualTurnover != null) income.minAnnualTurnoverMinor = paiseN(d.minAnnualTurnover)!;
  if (Object.keys(income).length) rule.income = { ...income, nearMissBps: 1000 };
  const map: Record<string, string> = {
    SALARIED: 'SALARIED',
    SELF_EMPLOYED: 'SELF_EMPLOYED',
    SELF_EMPLOYED_PROFESSIONAL: 'SELF_EMPLOYED_PROFESSIONAL',
    BUSINESS: 'SELF_EMPLOYED_BUSINESS',
  };
  const types = [
    ...new Set((d.employmentTypes ?? []).map((e) => map[e]).filter((e): e is string => !!e)),
  ];
  const employment: Record<string, unknown> = {};
  if (types.length && !(d.employmentTypes ?? []).includes('PENSIONER')) employment.types = types;
  if (d.minWorkExperienceMonths != null)
    employment.minWorkExperienceMonths = Math.round(d.minWorkExperienceMonths);
  if (d.minBusinessVintageMonths != null)
    employment.minBusinessVintageMonths = Math.round(d.minBusinessVintageMonths);
  if (Object.keys(employment).length) rule.employment = employment;
  if (d.minCreditScore != null && d.minCreditScore >= 300)
    rule.credit = { minScore: Math.round(d.minCreditScore) };
  if (d.maxLtvPct != null && d.maxLtvPct >= 10 && d.maxLtvPct <= 100)
    rule.property = { maxLtvBps: Math.round(d.maxLtvPct * 100) };
  const loan: Record<string, number> = {};
  if (d.amountMin != null) loan.minAmountMinor = paiseN(d.amountMin)!;
  if (d.amountMax != null) loan.maxAmountMinor = paiseN(d.amountMax)!;
  if (d.tenureMinMonths != null) loan.minTenureMonths = Math.round(d.tenureMinMonths);
  if (d.tenureMaxMonths != null) loan.maxTenureMonths = Math.round(d.tenureMaxMonths);
  if (Object.keys(loan).length) rule.loan = loan;
  if (Object.keys(rule).length === 1) return null;
  rule.notes =
    `Published eligibility of ${d.name} (${d.lender.displayName} website, ${d.verifiedOn}).`.slice(
      0,
      500,
    );
  const parsed = parseRule(rule);
  if (!parsed.ok)
    throw new Error(`${d.slug}: eligibility rule invalid: ${parsed.errors.join('; ')}`);
  return rule;
}

export function loanColumns(d: RealLoanJson) {
  return {
    loanType: d.loanType,
    minAmountMinor: paise(d.amountMin),
    maxAmountMinor: paise(d.amountMax),
    minRateBps: bps(d.rateMin),
    maxRateBps: bps(d.rateMax),
    aprBps: null,
    aprMinBps: null,
    aprMaxBps: null,
    minTenureMonths: int(d.tenureMinMonths),
    maxTenureMonths: int(d.tenureMaxMonths),
    processingFeeBpsMin: bps(d.processingFeePctMin),
    processingFeeBpsMax: bps(d.processingFeePctMax ?? d.processingFeePctMin),
    otherCharges: str(d.otherCharges),
    minAge: int(d.minAge),
    maxAge: int(d.maxAge),
    maxAgeAtMaturity: int(d.maxAgeAtMaturity),
    employmentTypes: (d.employmentTypes ?? []).filter((e) => EMPLOYMENT.has(e)),
    employerCategories: (d.employerCategories ?? []).slice(0, 30),
    minMonthlyIncomeMinor: paise(d.minMonthlyIncome),
    supportedCities: [],
    repaymentFrequency: str(d.repaymentFrequency),
    prepaymentTerms: str(d.prepaymentTerms),
    foreclosureTerms: str(d.foreclosureTerms),
    eligibilityNotes: str(d.eligibilityNotes),
    rateType: (d.rateType && RATE_TYPES.has(d.rateType)
      ? d.rateType
      : null) as Prisma.LoanProductDetailsCreateInput['rateType'],
    benchmark: str(d.benchmark),
    minWorkExperienceMonths: int(d.minWorkExperienceMonths),
    minBusinessVintageMonths: int(d.minBusinessVintageMonths),
    minTurnoverMinor: paise(d.minAnnualTurnover),
    minCreditScore: int(d.minCreditScore),
    minScoreBand: d.minCreditScore != null ? `${Math.round(d.minCreditScore)}+` : null,
    instant: bool(d.instant),
    preApprovedAvailable: bool(d.preApprovedAvailable),
    digitalProcess: bool(d.digitalProcess),
    expectedTatHours: int(d.expectedTatHours),
    disbursalHours: int(d.disbursalHours),
    maxLtvBps: bps(d.maxLtvPct),
    prepaymentPolicy: (d.prepaymentPolicy && PREPAY.has(d.prepaymentPolicy)
      ? d.prepaymentPolicy
      : null) as Prisma.LoanProductDetailsCreateInput['prepaymentPolicy'],
    foreclosureChargeBps: bps(d.foreclosureChargePct),
    partPaymentRules: str(d.partPaymentRules),
    moratoriumMonths: int(d.moratoriumMonths),
    topUpAvailable: bool(d.topUpAvailable),
    balanceTransferEligible: bool(d.balanceTransferEligible),
    segmentFlags: (d.segmentFlags ?? []).filter((s) => SEGMENTS.has(s)),
    kfsUrl: https(d.kfsUrl),
    sampleAgreementUrl: https(d.sampleAgreementUrl),
    categoryDetails: validateCategoryDetails(d.category, 'LOAN', convertDetails(d.categoryDetails))
      .value as Prisma.InputJsonValue,
  };
}

// ───────────────────────── seeder ─────────────────────────
export interface SeedRealOptions {
  adminId: string;
  hideSampleLoans?: boolean;
  categoryNames?: Record<string, string>;
}

export async function seedRealLoans(prisma: PrismaService, opts: SeedRealOptions): Promise<string> {
  const { items, errors, hash } = loadRealLoans();
  if (errors.length) throw new Error(`real loan data has problems:\n- ${errors.join('\n- ')}`);
  const now = new Date();
  const at = now.toISOString();
  const { adminId } = opts;

  const cats = new Map((await prisma.productCategory.findMany()).map((c) => [c.key, c.id]));
  for (const d of items)
    if (!cats.has(d.category)) throw new Error(`${d.slug}: category ${d.category} does not exist`);

  // lenders: one partner per lender key, from the first product that names it
  const partnerIds = new Map<string, string>();
  for (const d of items) {
    const l = d.lender;
    if (partnerIds.has(l.key)) continue;
    const profile = {
      legalName: l.legalName,
      displayName: l.displayName,
      lenderKind: l.kind,
      websiteUrl: https(l.websiteUrl),
      customerCarePhone: str(l.customerCarePhone),
      customerCareEmail: str(l.customerCareEmail),
      customerCareUrl: https(l.customerCareUrl),
      grievanceOfficerName: str(l.grievanceOfficerName),
      grievanceOfficerEmail: str(l.grievanceOfficerEmail),
      grievanceOfficerPhone: str(l.grievanceOfficerPhone),
      rbiLicenceNo: str(l.regulatoryId),
      coverage: ['IN'],
      status: 'APPROVED' as const,
      internalNotes:
        `Listed from ${l.displayName}'s official published information (no partnership or lead integration). Sources: ${(l.sources ?? []).join(' ')}`.slice(
          0,
          2000,
        ),
    };
    const row = await prisma.partner.upsert({
      where: { publicId: partnerPublicId(l.key) },
      update: profile,
      create: {
        publicId: partnerPublicId(l.key),
        type: 'LENDER',
        approvedAt: now,
        approvedBy: adminId,
        submittedBy: adminId,
        ...profile,
      },
    });
    partnerIds.set(l.key, row.id);
  }

  let created = 0;
  let updated = 0;
  for (const [idx, d] of items.entries()) {
    const categoryId = cats.get(d.category)!;
    const partnerId = partnerIds.get(d.lender.key)!;
    const verifiedAt = new Date(`${d.verifiedOn}T00:00:00Z`);
    const product = {
      name: d.name.slice(0, 200),
      summary: str(d.summary),
      description: str(d.description),
      benefits: (d.benefits ?? []).filter(Boolean),
      documentsRequired: (d.documentsRequired ?? []).filter(Boolean),
      faqs: (d.faqs ?? []).filter((f) => f?.q && f?.a).map((f) => ({ q: f.q, a: f.a })),
      disclaimers: disclaimers(d),
      metaTitle: metaTitle(d),
      metaDescription: metaDescription(d),
      partnerApplyUrl: https(d.officialUrl),
      dataSource: `${d.lender.displayName} official website (${new URL(d.officialUrl).hostname})`,
      fieldSources: fieldSources(d, at) as Prisma.InputJsonValue,
      isSample: false,
      status: 'PUBLISHED' as const,
      enabled: true,
      lastVerifiedAt: verifiedAt,
      updatedBy: adminId,
      sortOrder: 1000 + idx,
      categoryId,
      partnerId,
    };
    const loan = loanColumns(d);
    const rule = ruleFor(d);
    const fees = feeRows(d);

    const cur = await prisma.product.findUnique({
      where: { slug: d.slug },
      include: {
        loan: true,
        eligibilityRules: { where: { status: 'ACTIVE' }, orderBy: { version: 'desc' } },
      },
    });
    let productId: string;
    if (!cur) {
      const p = await prisma.product.create({
        data: {
          ...product,
          slug: d.slug,
          publicId: productPublicId(d.slug),
          publishedAt: now,
          createdBy: adminId,
          loan: { create: { ...loan } },
          loanFees: { create: fees },
          ...(rule
            ? {
                eligibilityRules: {
                  create: {
                    version: 1,
                    status: 'ACTIVE',
                    effectiveFrom: verifiedAt,
                    rule: rule as Prisma.InputJsonValue,
                    note: "From the lender's published eligibility.",
                    createdBy: adminId,
                    approvedBy: adminId,
                    approvedAt: now,
                  },
                },
              }
            : {}),
        },
      });
      productId = p.id;
      created++;
    } else {
      if (cur.isSample) throw new Error(`${d.slug}: slug is held by a sample product`);
      productId = cur.id;
      await prisma.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: cur.id },
          data: { ...product, version: { increment: 1 } },
        });
        await tx.loanProductDetails.upsert({
          where: { productId: cur.id },
          update: loan,
          create: { ...loan, productId: cur.id },
        });
        await tx.loanProductFee.deleteMany({ where: { productId: cur.id } });
        if (fees.length)
          await tx.loanProductFee.createMany({
            data: fees.map((f) => ({
              ...f,
              productId: cur.id,
            })) as Prisma.LoanProductFeeCreateManyInput[],
          });
        const active = cur.eligibilityRules[0];
        const same = active && JSON.stringify(active.rule) === JSON.stringify(rule);
        if (!same) {
          await tx.productEligibilityRule.updateMany({
            where: { productId: cur.id, status: 'ACTIVE' },
            data: { status: 'RETIRED' },
          });
          if (rule) {
            const last = await tx.productEligibilityRule.findFirst({
              where: { productId: cur.id },
              orderBy: { version: 'desc' },
            });
            await tx.productEligibilityRule.create({
              data: {
                productId: cur.id,
                version: (last?.version ?? 0) + 1,
                status: 'ACTIVE',
                effectiveFrom: verifiedAt,
                rule: rule as Prisma.InputJsonValue,
                note: "From the lender's published eligibility.",
                createdBy: adminId,
                approvedBy: adminId,
                approvedAt: now,
              },
            });
          }
        }
      });
      updated++;
    }
    if (loan.minRateBps !== null) {
      const last = await prisma.rateSnapshot.findFirst({
        where: { productId },
        orderBy: { capturedAt: 'desc' },
      });
      if (!last || last.rateMinBps !== loan.minRateBps || last.rateMaxBps !== loan.maxRateBps)
        await prisma.rateSnapshot.create({
          data: {
            productId,
            partnerId,
            categoryId,
            rateMinBps: loan.minRateBps,
            rateMaxBps: loan.maxRateBps,
            source: product.dataSource,
          },
        });
    }
  }

  let hidden = 0;
  if (opts.hideSampleLoans) {
    const r = await prisma.product.updateMany({
      where: { isSample: true, enabled: true, loan: { isNot: null } },
      data: { enabled: false },
    });
    hidden = r.count;
  }
  await prisma.systemSetting.upsert({
    where: { key: REAL_LOANS_HASH_KEY },
    update: { value: hash },
    create: { key: REAL_LOANS_HASH_KEY, value: hash },
  });
  return `real loans: ${created} created, ${updated} updated from ${items.length} files (${partnerIds.size} lenders); ${hidden} sample loans hidden`;
}
