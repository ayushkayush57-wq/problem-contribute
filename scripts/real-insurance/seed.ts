/**
 * REAL insurance catalogue: plans of real Indian insurers, researched from each insurer's official website, sales
 * brochure, policy wording and public disclosures (or irdai.gov.in). One JSON file per plan in
 * scripts/real-insurance/data/, each with the URL and the fact behind every figure ("sources") and the date it was
 * checked ("verifiedOn"). Unknown values are null and stay NULL in the database (never 0).
 *
 * These insurers are NOT integrated partners: the plan page sends the visitor to the insurer's own page
 * (partnerApplyUrl, through the tracked /go hand-off). There is no quote integration, so the quote journey is not
 * offered for them (see InsuranceQuotesService.availability) and the enquiry button is hidden (catalog.public.ts).
 *
 * Idempotent: re-running updates plans, riders and insurers in place. With hideSampleInsurance the fictional showcase
 * plans are disabled and the showcase insurers' simulated quote integrations switched off, so the insurance pages and
 * the quote journey show real insurers only.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '../../src/generated/prisma/client';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { validateCategoryDetails } from '../../src/modules/products/category-schemas';

export const REAL_INSURANCE_DIR = join(__dirname, 'data');
export const REAL_INSURANCE_HASH_KEY = 'catalog.real_insurance_hash';

type Num = number | null | undefined;
type Str = string | null | undefined;
type Bool = boolean | null | undefined;

interface InsurerJson {
  key: string;
  displayName: string;
  legalName: string;
  kind: 'LIFE' | 'GENERAL' | 'HEALTH';
  websiteUrl: string;
  customerCarePhone?: Str;
  customerCareEmail?: Str;
  customerCareUrl?: Str;
  grievanceOfficerName?: Str;
  grievanceOfficerEmail?: Str;
  grievanceOfficerPhone?: Str;
  irdaiRegNo?: Str;
  csrPct?: Num;
  csrFyStart?: Num;
  csrSource?: Str;
  csrUrl?: Str;
  incurredClaimRatioPct?: Num;
  solvencyRatio?: Num;
  sources?: string[];
}

export interface RealInsuranceJson {
  slug: string;
  name: string;
  category: string;
  policyType: string;
  officialUrl: string;
  insurer: InsurerJson;
  summary?: Str;
  description?: Str;
  benefits?: string[];
  documentsRequired?: string[];
  faqs?: { q: string; a: string }[];
  uin?: Str;
  coverMinRs?: Num;
  coverMaxRs?: Num;
  minEntryAge?: Num;
  maxEntryAge?: Num;
  minTermYears?: Num;
  maxTermYears?: Num;
  premiumFrequencies?: string[];
  premiumPaymentTerms?: number[];
  payoutOptions?: string[];
  smokerDifferentiated?: Bool;
  lifelongRenewal?: Bool;
  freeLookDays?: Num;
  networkHospitalCount?: Num;
  networkGarageCount?: Num;
  roomRentLimit?: Str;
  roomRentLimitText?: Str;
  copayPercent?: Num;
  deductibleRs?: Num;
  waitingPeriodDays?: Num;
  preHospDays?: Num;
  postHospDays?: Num;
  dayCareCount?: Num;
  restorationBenefit?: Bool;
  noClaimBonusPct?: Num;
  ayushCovered?: Bool;
  opdCovered?: Bool;
  maternityCovered?: Bool;
  ncbPct?: Num;
  zeroDepAvailable?: Bool;
  idvMinRs?: Num;
  idvMaxRs?: Num;
  tripType?: Str;
  geography?: string[];
  premiumFromRs?: Num;
  premiumNote?: Str;
  exclusions?: string[];
  addOns?: { label: string; description?: Str }[];
  riders?: { key: string; label: string; description?: Str; premiumNote?: Str }[];
  claimProcess?: Str;
  renewalTerms?: Str;
  brochureUrl?: Str;
  policyWordingUrl?: Str;
  categoryDetails?: Record<string, unknown>;
  sources: { field: string; url: string; fact: string }[];
  verifiedOn: string;
  researchNotes?: Str;
}

// ───────────────────────── conversions ─────────────────────────
const paise = (rs: Num): bigint | null =>
  rs === null || rs === undefined ? null : BigInt(Math.round(rs * 100));
const bps = (pct: Num): number | null =>
  pct === null || pct === undefined ? null : Math.round(pct * 100);
const int = (n: Num): number | null => (n === null || n === undefined ? null : Math.round(n));
const str = (s: Str): string | null => (s && s.trim() ? s.trim() : null);
const bool = (b: Bool): boolean | null => (typeof b === 'boolean' ? b : null);
const https = (u: Str): string | null =>
  u && /^https:\/\/[^\s]+$/.test(u.trim()) ? u.trim() : null;
const inr = (rupees: number): string =>
  rupees >= 1_00_00_000
    ? `₹${+(rupees / 1_00_00_000).toFixed(2)} crore`
    : rupees >= 1_00_000
      ? `₹${+(rupees / 1_00_000).toFixed(2)} lakh`
      : `₹${rupees.toLocaleString('en-IN')}`;

/** categoryDetails in the JSON use rupees and percents; the stored form uses paise (…Minor) and bps (…Bps). */
const MONEY_DETAIL_KEYS = new Set(['ambulanceCover', 'medicalCoverMax']);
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
  coverMinRs: 'insurance:minCoverMinor',
  coverMaxRs: 'insurance:maxCoverMinor',
  deductibleRs: 'insurance:deductibleMinor',
  noClaimBonusPct: 'insurance:noClaimBonusBps',
  ncbPct: 'insurance:ncbBps',
  idvMinRs: 'insurance:idvMinMinor',
  idvMaxRs: 'insurance:idvMaxMinor',
  premiumFromRs: 'insurance:premiumFromMinor',
  'insurer:csrPct': 'insurance:claimSettlementRatioBps',
  'insurer:incurredClaimRatioPct': 'insurance:incurredClaimRatioBps',
  'insurer:solvencyRatio': 'insurance:solvencyRatioBps',
};
/** JSON fields stored under the same name in insurance_product_details. */
const SAME_NAME = new Set([
  'uin',
  'minEntryAge',
  'maxEntryAge',
  'minTermYears',
  'maxTermYears',
  'premiumFrequencies',
  'premiumPaymentTerms',
  'payoutOptions',
  'smokerDifferentiated',
  'lifelongRenewal',
  'freeLookDays',
  'networkHospitalCount',
  'networkGarageCount',
  'roomRentLimit',
  'roomRentLimitText',
  'copayPercent',
  'waitingPeriodDays',
  'preHospDays',
  'postHospDays',
  'dayCareCount',
  'restorationBenefit',
  'ayushCovered',
  'opdCovered',
  'maternityCovered',
  'zeroDepAvailable',
  'tripType',
  'geography',
  'premiumNote',
  'exclusions',
  'addOns',
  'claimProcess',
  'renewalTerms',
  'brochureUrl',
  'policyWordingUrl',
]);
function fieldSources(d: RealInsuranceJson, at: string): Record<string, unknown> {
  const out: Record<string, { url: string; fact: string; year: number; by: string; at: string }[]> =
    {};
  const year = Number(d.verifiedOn.slice(0, 4));
  const add = (key: string, url: string, fact: string) =>
    (out[key] ??= []).push({ url, fact, year, by: 'research (official insurer website)', at });
  for (const s of d.sources) {
    if (!https(s.url)) continue;
    const f = s.field.replace(/\./g, ':');
    const key =
      SOURCE_KEY[f] ??
      (SAME_NAME.has(f)
        ? `insurance:${f}`
        : f.startsWith('categoryDetails:') || f.includes(':')
          ? f
          : `product:${f}`);
    add(key, s.url, s.fact);
  }
  const csrUrl = https(d.insurer.csrUrl);
  if (csrUrl && d.insurer.csrPct != null && !out['insurance:claimSettlementRatioBps'])
    add(
      'insurance:claimSettlementRatioBps',
      csrUrl,
      `${d.insurer.csrPct}% claim settlement ratio, FY ${d.insurer.csrFyStart}-${String(((d.insurer.csrFyStart ?? 0) + 1) % 100).padStart(2, '0')} (${d.insurer.csrSource ?? ''})`,
    );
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
const CATEGORY_TYPE: Record<string, string> = {
  health_insurance: 'HEALTH',
  term_insurance: 'TERM',
  car_insurance: 'CAR',
  two_wheeler_insurance: 'TWO_WHEELER',
  travel_insurance: 'TRAVEL',
  home_insurance: 'HOME',
  personal_accident_insurance: 'PERSONAL_ACCIDENT',
  critical_illness_insurance: 'CRITICAL_ILLNESS',
  savings_insurance: 'SAVINGS',
};
const FREQ = new Set(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'SINGLE']);
const PAYOUT = new Set(['LUMP_SUM', 'MONTHLY_INCOME', 'LUMP_SUM_PLUS_INCOME']);
const TRIP = new Set(['SINGLE', 'MULTI_TRIP_ANNUAL', 'STUDENT', 'DOMESTIC']);
const KINDS = new Set(['LIFE', 'GENERAL', 'HEALTH']);

export function loadRealInsurance(dir = REAL_INSURANCE_DIR): {
  items: RealInsuranceJson[];
  errors: string[];
  hash: string;
} {
  let files: string[];
  try {
    files = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort();
  } catch {
    return { items: [], errors: [], hash: '' };
  }
  const items: RealInsuranceJson[] = [];
  const errors: string[] = [];
  const h = createHash('sha256');
  for (const f of files) {
    const text = readFileSync(join(dir, f), 'utf8');
    h.update(f).update(text);
    let d: RealInsuranceJson;
    try {
      d = JSON.parse(text) as RealInsuranceJson;
    } catch (e) {
      errors.push(`${f}: invalid JSON (${(e as Error).message})`);
      continue;
    }
    const err = (m: string) => errors.push(`${f}: ${m}`);
    if (`${d.slug}.json` !== f) err('slug does not match the file name');
    if (!d.name || !d.category || !d.policyType) err('name, category and policyType are required');
    if (CATEGORY_TYPE[d.category] === undefined) err(`unknown category ${d.category}`);
    else if (CATEGORY_TYPE[d.category] !== d.policyType)
      err(`policyType ${d.policyType} does not match category ${d.category}`);
    if (!https(d.officialUrl)) err('officialUrl must be an https URL');
    const ins = d.insurer;
    if (!ins?.key || !ins.displayName || !ins.legalName || !https(ins.websiteUrl))
      err('insurer key, names and https websiteUrl are required');
    if (ins && !KINDS.has(ins.kind)) err(`insurer.kind ${ins.kind} is not LIFE, GENERAL or HEALTH`);
    if (ins?.csrPct != null) {
      if (ins.csrPct <= 0 || ins.csrPct > 100) err(`csrPct ${ins.csrPct} out of range`);
      if (!ins.csrFyStart || !str(ins.csrSource)) err('a CSR needs csrFyStart and csrSource');
    }
    if (
      ins?.incurredClaimRatioPct != null &&
      (ins.incurredClaimRatioPct <= 0 || ins.incurredClaimRatioPct > 300)
    )
      err('incurredClaimRatioPct out of range');
    if (ins?.solvencyRatio != null && (ins.solvencyRatio <= 0 || ins.solvencyRatio > 10))
      err('solvencyRatio must be a ratio such as 1.9');
    if (!Array.isArray(d.sources) || !d.sources.some((s) => https(s.url)))
      err('at least one https source is required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.verifiedOn ?? '')) err('verifiedOn must be YYYY-MM-DD');
    if (d.uin == null && d.coverMaxRs == null && d.minEntryAge == null && d.idvMaxRs == null)
      err('none of UIN, cover, entry age or IDV was verified');
    if (!(d.exclusions ?? []).filter(Boolean).length) err('exclusions are required to publish');
    const pairs: [Num, Num, string][] = [
      [d.coverMinRs, d.coverMaxRs, 'cover'],
      [d.minEntryAge, d.maxEntryAge, 'entry age'],
      [d.minTermYears, d.maxTermYears, 'term'],
      [d.idvMinRs, d.idvMaxRs, 'IDV'],
    ];
    for (const [a, z, what] of pairs) if (a != null && z != null && a > z) err(`${what} min > max`);
    const within = (v: Num, lo: number, hi: number, what: string) => {
      if (v != null && (v < lo || v > hi)) err(`${what} ${v} outside ${lo}-${hi}`);
    };
    within(d.minEntryAge, 0, 100, 'minEntryAge');
    within(d.maxEntryAge, 0, 100, 'maxEntryAge');
    within(d.minTermYears, 1, 100, 'minTermYears');
    within(d.maxTermYears, 1, 100, 'maxTermYears');
    within(d.freeLookDays, 0, 90, 'freeLookDays');
    within(d.copayPercent, 0, 100, 'copayPercent');
    within(d.waitingPeriodDays, 0, 3650, 'waitingPeriodDays');
    within(d.preHospDays, 0, 365, 'preHospDays');
    within(d.postHospDays, 0, 365, 'postHospDays');
    within(d.dayCareCount, 0, 2000, 'dayCareCount');
    within(d.networkHospitalCount, 0, 100000, 'networkHospitalCount');
    within(d.networkGarageCount, 0, 100000, 'networkGarageCount');
    within(d.noClaimBonusPct, 0, 1000, 'noClaimBonusPct');
    within(d.ncbPct, 0, 100, 'ncbPct');
    for (const x of d.premiumFrequencies ?? []) if (!FREQ.has(x)) err(`premiumFrequencies: ${x}`);
    for (const x of d.payoutOptions ?? []) if (!PAYOUT.has(x)) err(`payoutOptions: ${x}`);
    for (const x of d.premiumPaymentTerms ?? [])
      if (!Number.isInteger(x) || x < 1 || x > 100) err(`premiumPaymentTerms: ${x}`);
    if (d.tripType && !TRIP.has(d.tripType)) err(`tripType ${d.tripType}`);
    if (d.premiumFromRs != null && !str(d.premiumNote))
      err('premiumFromRs needs a premiumNote stating its basis');
    const keys = new Set<string>();
    for (const r of d.riders ?? []) {
      if (!r?.key || !r.label) err('rider key and label are required');
      else if (keys.has(riderKey(r.key))) err(`duplicate rider key ${r.key}`);
      else keys.add(riderKey(r.key));
    }
    const det = validateCategoryDetails(d.category, 'INSURANCE', convertDetails(d.categoryDetails));
    if (!det.ok) err(det.errors.join('; '));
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
const riderKey = (k: string) =>
  k
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
const partnerPublicId = (key: string) =>
  `prt_rins_${key.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`.slice(0, 40);
const productPublicId = (slug: string) =>
  `prd_rins_${createHash('sha1').update(slug).digest('hex').slice(0, 12)}`;
const fy = (start: number) => `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`;

function metaTitle(d: RealInsuranceJson): string {
  const opts = [
    `${d.name}: Cover, Features, Claims`,
    `${d.name} by ${d.insurer.displayName}`,
    d.name,
  ];
  for (const c of opts) if (c.length <= 60) return c;
  return d.name.slice(0, 60);
}

function metaDescription(d: RealInsuranceJson): string {
  const bits: string[] = [];
  if (d.coverMaxRs != null)
    bits.push(
      d.coverMinRs != null
        ? `cover ${inr(d.coverMinRs)} to ${inr(d.coverMaxRs)}`
        : `cover up to ${inr(d.coverMaxRs)}`,
    );
  if (d.minEntryAge != null && d.maxEntryAge != null)
    bits.push(`entry age ${d.minEntryAge}-${d.maxEntryAge}`);
  const head = `${d.name} by ${d.insurer.displayName}${bits.length ? `: ${bits.join(', ')}` : ''}.`;
  const full = `${head} Features, exclusions and claim process from the insurer's documents.`;
  return (full.length <= 160 ? full : head).slice(0, 160);
}

function disclaimers(d: RealInsuranceJson): string[] {
  const on = new Date(`${d.verifiedOn}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const out = [
    `Plan details are taken from ${d.insurer.displayName}'s official website, sales brochure and policy wording as published on ${on}, and can change. Read the sales brochure and policy wording carefully before buying; the policy wording governs cover, waiting periods and exclusions.`,
    `Premiums depend on age, cover, health or vehicle details, location and underwriting. ${d.insurer.displayName} confirms the final premium and decides whether to accept the proposal.`,
    `Fincaploan does not currently have a partnership with ${d.insurer.displayName} and does not sell this policy: buying takes you to the insurer's own website.`,
  ];
  if (d.insurer.csrPct != null)
    out.push(
      'The claim settlement ratio shown is for the insurer as a whole for the year stated; it is not a promise about any individual claim.',
    );
  return out;
}

export function insuranceColumns(d: RealInsuranceJson) {
  const i = d.insurer;
  const csr = i.csrPct != null && i.csrFyStart && str(i.csrSource);
  return {
    policyType: d.policyType,
    uin: str(d.uin),
    minCoverMinor: paise(d.coverMinRs),
    maxCoverMinor: paise(d.coverMaxRs),
    minEntryAge: int(d.minEntryAge),
    maxEntryAge: int(d.maxEntryAge),
    minTermYears: int(d.minTermYears),
    maxTermYears: int(d.maxTermYears),
    minPolicyTermYears: int(d.minTermYears),
    premiumFrequencies: (d.premiumFrequencies ?? []).filter((x) => FREQ.has(x)),
    premiumPaymentTerms: (d.premiumPaymentTerms ?? []).filter((x) => Number.isInteger(x)),
    payoutOptions: (d.payoutOptions ?? []).filter((x) => PAYOUT.has(x)),
    smokerDifferentiated: bool(d.smokerDifferentiated),
    lifelongRenewal: bool(d.lifelongRenewal),
    freeLookDays: int(d.freeLookDays),
    claimSettlementRatioBps: csr ? bps(i.csrPct) : null,
    csrYear: csr ? int(i.csrFyStart) : null,
    csrSource: csr
      ? `${str(i.csrSource)} (insurer-level, ${fy(i.csrFyStart!)})`.slice(0, 300)
      : null,
    incurredClaimRatioBps: bps(i.incurredClaimRatioPct),
    solvencyRatioBps: i.solvencyRatio != null ? Math.round(i.solvencyRatio * 10000) : null,
    networkHospitalCount: int(d.networkHospitalCount),
    networkGarageCount: int(d.networkGarageCount),
    roomRentLimit: str(d.roomRentLimit),
    roomRentLimitText: str(d.roomRentLimitText),
    copayPercent: int(d.copayPercent),
    deductibleMinor: paise(d.deductibleRs),
    waitingPeriodDays: int(d.waitingPeriodDays),
    preHospDays: int(d.preHospDays),
    postHospDays: int(d.postHospDays),
    dayCareCount: int(d.dayCareCount),
    restorationBenefit: bool(d.restorationBenefit),
    noClaimBonusBps: bps(d.noClaimBonusPct),
    ayushCovered: bool(d.ayushCovered),
    opdCovered: bool(d.opdCovered),
    maternityCovered: bool(d.maternityCovered),
    ncbBps: bps(d.ncbPct),
    zeroDepAvailable: bool(d.zeroDepAvailable),
    idvMinMinor: paise(d.idvMinRs),
    idvMaxMinor: paise(d.idvMaxRs),
    tripType: d.tripType && TRIP.has(d.tripType) ? d.tripType : null,
    geography: (d.geography ?? []).filter(Boolean).slice(0, 20),
    premiumFromMinor: paise(d.premiumFromRs),
    premiumSource:
      d.premiumFromRs != null
        ? `${d.insurer.displayName} official website (${new URL(d.officialUrl).hostname})`
        : null,
    premiumAsOf: d.premiumFromRs != null ? new Date(`${d.verifiedOn}T00:00:00Z`) : null,
    premiumNote: str(d.premiumNote),
    exclusions: (d.exclusions ?? []).filter(Boolean),
    addOns: (d.addOns ?? [])
      .filter((a) => a?.label)
      .map((a) => ({ label: a.label, description: str(a.description) })) as Prisma.InputJsonValue,
    claimProcess: str(d.claimProcess),
    renewalTerms: str(d.renewalTerms),
    brochureUrl: https(d.brochureUrl),
    policyWordingUrl: https(d.policyWordingUrl),
    extra: {} as Prisma.InputJsonValue,
    categoryDetails: validateCategoryDetails(
      d.category,
      'INSURANCE',
      convertDetails(d.categoryDetails),
    ).value as Prisma.InputJsonValue,
  };
}

export function riderRows(d: RealInsuranceJson) {
  return (d.riders ?? [])
    .filter((r) => r?.key && r.label)
    .map((r, k) => ({
      key: riderKey(r.key),
      label: r.label.slice(0, 200),
      description: str(r.description),
      optional: true,
      premiumNote: str(r.premiumNote),
      sortOrder: k,
    }));
}

// ───────────────────────── seeder ─────────────────────────
export interface SeedRealInsuranceOptions {
  adminId: string;
  hideSampleInsurance?: boolean;
}

export async function seedRealInsurance(
  prisma: PrismaService,
  opts: SeedRealInsuranceOptions,
): Promise<string> {
  const { items, errors, hash } = loadRealInsurance();
  if (errors.length) throw new Error(`real insurance data has problems:\n- ${errors.join('\n- ')}`);
  if (!items.length) return 'real insurance: no files';
  const now = new Date();
  const at = now.toISOString();
  const { adminId } = opts;

  const cats = new Map((await prisma.productCategory.findMany()).map((c) => [c.key, c.id]));
  const CAT_NAMES: Record<string, string> = {
    health_insurance: 'Health Insurance',
    term_insurance: 'Term Insurance',
    car_insurance: 'Car Insurance',
    two_wheeler_insurance: 'Two-Wheeler Insurance',
    travel_insurance: 'Travel Insurance',
    home_insurance: 'Home Insurance',
    personal_accident_insurance: 'Personal Accident Insurance',
    critical_illness_insurance: 'Critical Illness Insurance',
    savings_insurance: 'Savings and Guaranteed Plans',
  };
  for (const d of items)
    if (!cats.has(d.category)) {
      const c = await prisma.productCategory.upsert({
        where: { key: d.category },
        update: {},
        create: {
          key: d.category,
          name: CAT_NAMES[d.category] ?? d.category,
          vertical: 'INSURANCE',
        },
      });
      cats.set(d.category, c.id);
    }

  // insurers: one partner per insurer key, from the first plan that names it (CSR taken from any plan that has one)
  const partnerIds = new Map<string, string>();
  for (const d of items) {
    const i = d.insurer;
    if (partnerIds.has(i.key)) continue;
    const withCsr = items.find((x) => x.insurer.key === i.key && x.insurer.csrPct != null)?.insurer;
    const profile = {
      legalName: i.legalName,
      displayName: i.displayName,
      lenderKind: 'INSURER' as const,
      websiteUrl: https(i.websiteUrl),
      customerCarePhone: str(i.customerCarePhone),
      customerCareEmail: str(i.customerCareEmail),
      customerCareUrl: https(i.customerCareUrl),
      grievanceOfficerName: str(i.grievanceOfficerName),
      grievanceOfficerEmail: str(i.grievanceOfficerEmail),
      grievanceOfficerPhone: str(i.grievanceOfficerPhone),
      irdaiRegNo: str(i.irdaiRegNo),
      coverage: ['IN'],
      status: 'APPROVED' as const,
      internalNotes:
        `Listed from ${i.displayName}'s official published information (no partnership, quote or lead integration). Sources: ${(i.sources ?? []).join(' ')}`.slice(
          0,
          2000,
        ),
    };
    const row = await prisma.partner.upsert({
      where: { publicId: partnerPublicId(i.key) },
      update: profile,
      create: {
        publicId: partnerPublicId(i.key),
        type: 'INSURER',
        approvedAt: now,
        approvedBy: adminId,
        submittedBy: adminId,
        ...profile,
      },
    });
    partnerIds.set(i.key, row.id);
    if (withCsr?.csrPct != null && withCsr.csrFyStart && str(withCsr.csrSource)) {
      const data = {
        csrIndividualBps: bps(withCsr.csrPct),
        icrBps: bps(withCsr.incurredClaimRatioPct),
        solvencyRatioBps:
          withCsr.solvencyRatio != null ? Math.round(withCsr.solvencyRatio * 10000) : null,
        sourceUrl: https(withCsr.csrUrl),
        verifiedAt: new Date(`${d.verifiedOn}T00:00:00Z`),
        verifiedBy: adminId,
      };
      const source = str(withCsr.csrSource)!.slice(0, 200);
      await prisma.insurerStats.upsert({
        where: {
          partnerId_year_source: {
            partnerId: row.id,
            year: Math.round(withCsr.csrFyStart),
            source,
          },
        },
        update: data,
        create: { partnerId: row.id, year: Math.round(withCsr.csrFyStart), source, ...data },
      });
    }
  }

  let created = 0;
  let updated = 0;
  for (const [idx, d] of items.entries()) {
    const categoryId = cats.get(d.category)!;
    const partnerId = partnerIds.get(d.insurer.key)!;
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
      dataSource: `${d.insurer.displayName} official website (${new URL(d.officialUrl).hostname})`,
      fieldSources: fieldSources(d, at) as Prisma.InputJsonValue,
      isSample: false,
      status: 'PUBLISHED' as const,
      enabled: true,
      lastVerifiedAt: verifiedAt,
      updatedBy: adminId,
      sortOrder: 2000 + idx,
      categoryId,
      partnerId,
    };
    const ins = insuranceColumns(d);
    const riders = riderRows(d);
    const cur = await prisma.product.findUnique({ where: { slug: d.slug } });
    if (!cur) {
      await prisma.product.create({
        data: {
          ...product,
          slug: d.slug,
          publicId: productPublicId(d.slug),
          publishedAt: now,
          createdBy: adminId,
          insurance: { create: ins },
          riders: { create: riders },
        },
      });
      created++;
    } else {
      if (cur.isSample) throw new Error(`${d.slug}: slug is held by a sample product`);
      await prisma.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: cur.id },
          data: { ...product, version: { increment: 1 } },
        });
        await tx.insuranceProductDetails.upsert({
          where: { productId: cur.id },
          update: ins,
          create: { ...ins, productId: cur.id },
        });
        await tx.insuranceRider.deleteMany({ where: { productId: cur.id } });
        if (riders.length)
          await tx.insuranceRider.createMany({
            data: riders.map((r) => ({ ...r, productId: cur.id })),
          });
      });
      updated++;
    }
  }

  let hidden = 0;
  if (opts.hideSampleInsurance) {
    const r = await prisma.product.updateMany({
      where: { isSample: true, enabled: true, insurance: { isNot: null } },
      data: { enabled: false },
    });
    hidden = r.count;
    // the showcase insurers' simulated quotes would otherwise invent plans and prices for the quote journey
    await prisma.partnerIntegration.updateMany({
      where: {
        kind: 'QUOTE',
        mode: 'SIMULATOR',
        partner: { publicId: { startsWith: 'prt_shw_' } },
      },
      data: { enabled: false },
    });
  }
  await prisma.systemSetting.upsert({
    where: { key: REAL_INSURANCE_HASH_KEY },
    update: { value: hash },
    create: { key: REAL_INSURANCE_HASH_KEY, value: hash },
  });
  return `real insurance: ${created} created, ${updated} updated from ${items.length} files (${partnerIds.size} insurers); ${hidden} sample plans hidden`;
}
