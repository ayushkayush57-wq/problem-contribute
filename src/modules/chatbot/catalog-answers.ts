import { inr, inrRound, pct } from './chunk-builders';
import { unknownEntity } from './text';

/**
 * Deterministic answers to catalogue questions ("which personal loan has the lowest rate?", "documents for a home
 * loan", "compare A and B", "waiting period of X", "health plans for senior citizens") read straight from the PUBLIC
 * catalogue snapshot (the same visibility rules as the product pages). No model is involved, so every figure is the
 * stored figure, printed with its source and date; a value the provider did not publish is said to be not published.
 *
 * Pure and free of Nest/Prisma so it can be unit-tested and run by the offline eval harness.
 */

// ───────────────────────────── snapshot types ─────────────────────────────

export interface CatLoan {
  minRateBps: number | null;
  maxRateBps: number | null;
  aprBps: number | null;
  minAmountMinor: number | null;
  maxAmountMinor: number | null;
  minTenureMonths: number | null;
  maxTenureMonths: number | null;
  processingFeeBpsMin: number | null;
  processingFeeBpsMax: number | null;
  otherCharges: string | null;
  minAge: number | null;
  maxAge: number | null;
  employmentTypes: string[];
  minMonthlyIncomeMinor: number | null;
  supportedCities: string[];
  prepaymentTerms: string | null;
  foreclosureTerms: string | null;
  foreclosureChargeBps: number | null;
  partPaymentRules: string | null;
  eligibilityNotes: string | null;
  minCreditScore: number | null;
  minWorkExperienceMonths: number | null;
  minBusinessVintageMonths: number | null;
  maxLtvBps: number | null;
  disbursalHours: number | null;
  instant: boolean | null;
  moratoriumMonths: number | null;
  topUpAvailable: boolean | null;
  balanceTransferEligible: boolean | null;
  rateSlabs: { minScore: number | null; maxScore: number | null; rateBps: number }[];
  fees: string[];
}

export interface CatInsurance {
  policyType: string;
  minCoverMinor: number | null;
  maxCoverMinor: number | null;
  minEntryAge: number | null;
  maxEntryAge: number | null;
  minTermYears: number | null;
  maxTermYears: number | null;
  waitingPeriodDays: number | null;
  copayPercent: number | null;
  roomRent: string | null;
  exclusions: string[];
  claimProcess: string | null;
  renewalTerms: string | null;
  csrBps: number | null;
  csrYear: number | null;
  csrSource: string | null;
  premiumFromMinor: number | null;
  premiumSource: string | null;
  premiumAsOf: string | null;
  freeLookDays: number | null;
  networkHospitalCount: number | null;
  networkGarageCount: number | null;
  restorationBenefit: boolean | null;
  lifelongRenewal: boolean | null;
  ncbBps: number | null;
  preHospDays: number | null;
  postHospDays: number | null;
  maternityCovered: boolean | null;
  opdCovered: boolean | null;
  zeroDepAvailable: boolean | null;
  /** Optional covers listed on the plan (motor add-ons, health optional covers); riders are separate. */
  addOns: { label: string; description: string | null }[];
  pedWaitingMonths: number | null;
  specificDiseaseWaitingMonths: number | null;
  maternityWaitingMonths: number | null;
}

export interface CatProduct {
  slug: string;
  name: string;
  provider: string;
  providerSlug: string | null;
  category: { key: string; name: string; vertical: 'LOAN' | 'INSURANCE' };
  summary: string | null;
  description: string | null;
  benefits: string[];
  documents: string[];
  faqs: { q: string; a: string }[];
  dataSource: string | null;
  asOf: string | null;
  loan: CatLoan | null;
  insurance: CatInsurance | null;
  riders: { label: string; description: string | null; optional: boolean }[];
}

export interface CatCategory {
  key: string;
  name: string;
  vertical: string;
}

export interface CatalogSnapshot {
  products: CatProduct[];
  categories: CatCategory[];
}

export interface CatalogReply {
  tool: 'catalog';
  /** 'tool_products' for plain listings (kept for the existing contract), 'answer' for everything else. */
  behaviour: 'answer' | 'tool_products';
  intent: string;
  text: string;
  citations: { kind: string; id: string; url: string; title: string }[];
  actions: { type: 'link'; label: string; url: string }[];
  quickReplies: string[];
}

// ───────────────────────────── conversion from DB / fixture rows ─────────────────────────────

const n = (v: unknown): number | null =>
  typeof v === 'number'
    ? v
    : typeof v === 'bigint'
      ? Number(v)
      : typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))
        ? Number(v)
        : null;
const s = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const b = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);
/** Per-category structured details of an insurance row (waiting periods and the like). */
const det = (i: Record<string, unknown>): Record<string, unknown> =>
  i.categoryDetails && typeof i.categoryDetails === 'object'
    ? (i.categoryDetails as Record<string, unknown>)
    : {};
const arr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [];
const iso = (v: unknown): string | null =>
  v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'string' ? v.slice(0, 10) : null;

function feeLine(f: Record<string, unknown>): string | null {
  const label = s(f.label);
  if (!label) return null;
  const parts: string[] = [];
  const flat = n(f.flatMinor);
  const p = n(f.percentBps);
  if (flat !== null) parts.push(flat === 0 ? 'Nil' : inr(flat));
  if (p !== null) parts.push(pct(p));
  const bounds: string[] = [];
  if (n(f.minMinor) !== null) bounds.push(`min ${inr(n(f.minMinor)!)}`);
  if (n(f.maxMinor) !== null) bounds.push(`max ${inr(n(f.maxMinor)!)}`);
  let t = parts.join(' + ') || 'amount not published';
  if (bounds.length) t += ` (${bounds.join(', ')})`;
  if (f.gstApplicable === true && t !== 'Nil') t += ' + GST';
  if (s(f.appliesWhen)) t += `, ${s(f.appliesWhen)}`;
  return `${label}${f.platformFee ? ' (platform fee)' : ''}: ${t}`;
}

/** Maps a Prisma product row (with category, partner, loan, insurance, loanFees, rateSlabs, riders) or a fixture row. */
export function toCatProduct(
  row: Record<string, unknown>,
  providerSlug: string | null = null,
): CatProduct {
  const r = row as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const l = r.loan as Record<string, unknown> | null | undefined;
  const i = r.insurance as Record<string, unknown> | null | undefined;
  const faqs = Array.isArray(r.faqs)
    ? (r.faqs as unknown[])
        .map((f) => f as Record<string, unknown>)
        // the catalogue stores { q, a }; older rows used { question, answer }
        .map((f) => ({ q: f?.q ?? f?.question, a: f?.a ?? f?.answer }))
        .filter((f) => typeof f.q === 'string' && typeof f.a === 'string')
        .map((f) => ({ q: String(f.q), a: String(f.a) }))
    : [];
  return {
    slug: String(r.slug),
    name: String(r.name),
    provider: String(r.partner?.displayName ?? r.provider?.name ?? 'the provider'),
    providerSlug,
    category: {
      key: String(r.category?.key ?? ''),
      name: String(r.category?.name ?? ''),
      vertical: r.category?.vertical === 'INSURANCE' ? 'INSURANCE' : 'LOAN',
    },
    summary: s(r.summary),
    description: s(r.description),
    benefits: arr(r.benefits),
    documents: arr(r.documentsRequired),
    faqs,
    dataSource: s(r.dataSource),
    asOf: iso(r.lastVerifiedAt),
    loan: l
      ? {
          minRateBps: n(l.minRateBps),
          maxRateBps: n(l.maxRateBps),
          aprBps: n(l.aprBps),
          minAmountMinor: n(l.minAmountMinor),
          maxAmountMinor: n(l.maxAmountMinor),
          minTenureMonths: n(l.minTenureMonths),
          maxTenureMonths: n(l.maxTenureMonths),
          processingFeeBpsMin: n(l.processingFeeBpsMin),
          processingFeeBpsMax: n(l.processingFeeBpsMax),
          otherCharges: s(l.otherCharges),
          minAge: n(l.minAge),
          maxAge: n(l.maxAge),
          employmentTypes: arr(l.employmentTypes),
          minMonthlyIncomeMinor: n(l.minMonthlyIncomeMinor),
          supportedCities: arr(l.supportedCities),
          prepaymentTerms: s(l.prepaymentTerms),
          foreclosureTerms: s(l.foreclosureTerms),
          foreclosureChargeBps: n(l.foreclosureChargeBps),
          partPaymentRules: s(l.partPaymentRules),
          eligibilityNotes: s(l.eligibilityNotes),
          minCreditScore: n(l.minCreditScore),
          minWorkExperienceMonths: n(l.minWorkExperienceMonths),
          minBusinessVintageMonths: n(l.minBusinessVintageMonths),
          maxLtvBps: n(l.maxLtvBps),
          disbursalHours: n(l.disbursalHours),
          instant: b(l.instant),
          moratoriumMonths: n(l.moratoriumMonths),
          topUpAvailable: b(l.topUpAvailable),
          balanceTransferEligible: b(l.balanceTransferEligible),
          rateSlabs: (Array.isArray(r.rateSlabs) ? (r.rateSlabs as Record<string, unknown>[]) : [])
            .filter((x) => n(x.rateBps) !== null)
            .map((x) => ({
              minScore: n(x.minScore),
              maxScore: n(x.maxScore),
              rateBps: n(x.rateBps)!,
            })),
          fees: (Array.isArray(r.loanFees) ? (r.loanFees as Record<string, unknown>[]) : [])
            .map(feeLine)
            .filter((x): x is string => !!x),
        }
      : null,
    insurance: i
      ? {
          policyType: String(i.policyType ?? ''),
          minCoverMinor: n(i.minCoverMinor),
          maxCoverMinor: n(i.maxCoverMinor),
          minEntryAge: n(i.minEntryAge),
          maxEntryAge: n(i.maxEntryAge),
          minTermYears: n(i.minTermYears),
          maxTermYears: n(i.maxTermYears),
          waitingPeriodDays: n(i.waitingPeriodDays),
          copayPercent: n(i.copayPercent),
          roomRent: s(i.roomRentLimitText) ?? s(i.roomRentLimit),
          exclusions: arr(i.exclusions),
          claimProcess: s(i.claimProcess),
          renewalTerms: s(i.renewalTerms),
          csrBps: n(i.claimSettlementRatioBps),
          csrYear: n(i.csrYear),
          csrSource: s(i.csrSource),
          premiumFromMinor: n(i.premiumFromMinor),
          premiumSource: s(i.premiumSource),
          premiumAsOf: iso(i.premiumAsOf),
          freeLookDays: n(i.freeLookDays),
          networkHospitalCount: n(i.networkHospitalCount),
          networkGarageCount: n(i.networkGarageCount),
          restorationBenefit: b(i.restorationBenefit),
          lifelongRenewal: b(i.lifelongRenewal),
          ncbBps: n(i.ncbBps) ?? n(i.noClaimBonusBps),
          preHospDays: n(i.preHospDays),
          postHospDays: n(i.postHospDays),
          maternityCovered: b(i.maternityCovered),
          opdCovered: b(i.opdCovered),
          zeroDepAvailable: b(i.zeroDepAvailable),
          addOns: (Array.isArray(i.addOns) ? (i.addOns as Record<string, unknown>[]) : [])
            .filter((x) => x && s(x.label))
            .map((x) => ({ label: s(x.label)!, description: s(x.description) })),
          pedWaitingMonths: n(det(i).pedWaitingMonths),
          specificDiseaseWaitingMonths: n(det(i).specificDiseaseWaitingMonths),
          maternityWaitingMonths: n(det(i).maternityWaitingMonths),
        }
      : null,
    riders: (Array.isArray(r.riders) ? (r.riders as Record<string, unknown>[]) : [])
      .filter((x) => s(x.label))
      .map((x) => ({
        label: s(x.label)!,
        description: s(x.description),
        optional: x.optional !== false,
      })),
  };
}

// ───────────────────────────── text helpers ─────────────────────────────

const words = (t: string): string[] =>
  t
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\[dev sample\]/g, ' ')
    .replace(/[’']s\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
const sing = (w: string): string =>
  w.length > 4 && w.endsWith('ies')
    ? `${w.slice(0, -3)}y`
    : w.length > 3 && w.endsWith('s') && !w.endsWith('ss')
      ? w.slice(0, -1)
      : w;
const wordSet = (t: string): Set<string> => new Set(words(t).flatMap((w) => [w, sing(w)]));

const GENERIC = new Set(
  (
    'loan insurance plan policy cover card credit personal home car gold business education two wheeler the of and for ' +
    'sample dev life a an with by to in on health term travel motor bike vehicle housing accident accidental critical ' +
    'illness property against securities balance transfer savings guaranteed child protection protect secure insurer ' +
    'bank finance financial'
  ).split(' '),
);
/** Question vocabulary that also appears in product names ("Guaranteed Income Plan"): never enough to name a product. */
const ASPECT_WORDS = new Set(
  'income salary rate rates fee fees premium return returns claim tenure age document eligibility interest amount benefit network hospital score free instant quick'.split(
    ' ',
  ),
);
const PROVIDER_GENERIC = new Set(
  (
    'bank finance financial insurance general life health co company ltd limited housing assurance services capital ' +
    'sample dev the of and india credit fin insurer one two small corporation corp nbfc home motor'
  ).split(' '),
);
const distinctive = (name: string, generic: Set<string>): string[] => [
  ...new Set(
    words(name)
      .map(sing)
      .filter((w) => w.length >= 3 && !generic.has(w)),
  ),
];

const months = (m: number): string =>
  m % 12 === 0 && m >= 12 ? `${m / 12} year${m === 12 ? '' : 's'}` : `${m} months`;
const range = (a: number | null, z: number | null, f: (x: number) => string): string | null => {
  if (a === null && z === null) return null;
  if (a !== null && z !== null) return a === z ? f(a) : `${f(a)} to ${f(z)}`;
  return a !== null ? `from ${f(a)}` : `up to ${f(z!)}`;
};
const money = (m: number): string => inrRound(m);
/** "12 to 60 months (1 to 5 years)": months are what lenders publish; years are easier to read. */
const tenureText = (a: number | null, z: number | null): string | null => {
  const r = range(a, z, String);
  if (!r) return null;
  const whole = [a, z].every((x) => x === null || x % 12 === 0);
  const yrs = whole ? range(a === null ? null : a / 12, z === null ? null : z / 12, String) : null;
  return `${r} months${yrs ? ` (${yrs} ${yrs === '1' ? 'year' : 'years'})` : ''}`;
};
const human = (v: string): string => v.toLowerCase().replace(/_/g, ' ');
const sentence = (v: string): string => v.replace(/[.\s]+$/, '');
const NP = 'not published';
/** Keeps one line of a side-by-side comparison readable; the product page has the full text. */
const short = (v: string, max = 180): string =>
  v.length <= max ? v : `${v.slice(0, max - 1).replace(/\s+\S*$/, '')}… (see the product page)`;

// ───────────────────────────── categories ─────────────────────────────

/** Ordered: the first matching alias wins, so "two-wheeler insurance" never becomes a two-wheeler loan. */
const CATEGORY_ALIASES: [string, RegExp][] = [
  ['home_loan_balance_transfer', /\bbalance[- ]transfer\b/],
  [
    'loan_against_property',
    /\b(?:loans? against (?:a |my |your )?property|lap|property loans?|mortgage loans?)\b/,
  ],
  [
    'loan_against_securities',
    /\b(?:loans? against (?:securities|shares|mutual funds?|fds?|fixed deposits?|bonds)|las)\b/,
  ],
  [
    'two_wheeler_insurance',
    /\b(?:two[- ]?wheeler|bike|scooter|motorcycle)s? (?:insurance|cover|policy|policies|plans?)\b/,
  ],
  ['two_wheeler_loan', /\b(?:two[- ]?wheeler|bike|scooter|motorcycle)s? (?:loans?|finance)\b/],
  ['car_insurance', /\b(?:car|motor|vehicle|auto) (?:insurance|cover|policy|policies|plans?)\b/],
  ['car_loan', /\b(?:car|auto|vehicle) (?:loans?|finance)\b/],
  ['critical_illness_insurance', /\bcritical[- ]illness\b/],
  [
    'personal_accident_insurance',
    /\b(?:personal )?accident(?:al)? (?:insurance|cover|policy|policies|plans?)\b/,
  ],
  ['travel_insurance', /\btravel (?:insurance|cover|policy|policies|plans?)\b/],
  [
    'home_insurance',
    /\b(?:home|house|property|householder'?s?) (?:insurance|cover|policy|policies)\b/,
  ],
  [
    'savings_insurance',
    /\b(?:savings? (?:plans?|insurance|policy|policies)|guaranteed (?:return|income|savings?) plans?|guaranteed plans?|endowment|child (?:plans?|savings?))\b/,
  ],
  ['term_insurance', /\bterm (?:insurance|plans?|life|cover|policy|policies)\b|\blife cover\b/],
  [
    'health_insurance',
    /\b(?:health (?:insurance|cover|plans?|policy|policies)|mediclaim|medical insurance)\b/,
  ],
  ['personal_loan', /\bpersonal loans?\b/],
  ['home_loan', /\b(?:home|housing) loans?\b/],
  ['gold_loan', /\bgold loans?\b/],
  ['business_loan', /\b(?:business|msme|sme) loans?\b/],
  ['education_loan', /\b(?:education|student|study) loans?\b/],
  ['credit_card', /\bcredit cards?\b/],
];

export function detectCategory(text: string, cats: CatCategory[]): CatCategory | null {
  const t = text.normalize('NFKC').toLowerCase();
  for (const [key, rx] of CATEGORY_ALIASES) {
    if (!rx.test(t)) continue;
    const c = cats.find((x) => x.key === key);
    if (c) return c;
  }
  // fall back to category display names: every name word must be present (most specific wins)
  const have = wordSet(t);
  let best: { c: CatCategory; k: number } | null = null;
  for (const c of cats) {
    const need = [...new Set(words(c.name).map(sing))].filter((w) => w !== 'and');
    if (!need.length || !need.every((w) => have.has(w))) continue;
    if (!best || need.length > best.k) best = { c, k: need.length };
  }
  return best?.c ?? null;
}

function detectVertical(text: string): 'LOAN' | 'INSURANCE' | null {
  const t = text.toLowerCase();
  const ins = /\b(?:insurance|insurers?|policy|policies|bima|premiums?|mediclaim)\b/.test(t);
  const loan = /\b(?:loans?|lenders?|borrow|emi|credit cards?)\b/.test(t);
  if (ins && !loan) return 'INSURANCE';
  if (loan && !ins) return 'LOAN';
  return null;
}

// ───────────────────────────── aspects ─────────────────────────────

type Vertical = 'LOAN' | 'INSURANCE';
interface Aspect {
  key: string;
  label: string;
  rx: RegExp;
  v?: Vertical;
  /** One-line value for a product, or null when the provider did not publish it. */
  value: (p: CatProduct) => string | null;
  /** Multi-line detail for a single-product answer (defaults to `value`). */
  detail?: (p: CatProduct) => string[] | null;
  /** Numeric key for "lowest / highest" questions. */
  metric?: (p: CatProduct) => number | null;
  /** Direction that "best"/"top" means for this metric. */
  better?: 'low' | 'high';
}

const L = (p: CatProduct) => p.loan;
const I = (p: CatProduct) => p.insurance;

function rateText(p: CatProduct): string | null {
  const l = L(p);
  if (!l) return null;
  const r = range(l.minRateBps, l.maxRateBps, pct);
  if (!r) return null;
  return `${r} a year${l.aprBps !== null ? ` (APR ${pct(l.aprBps)})` : ''}`;
}
function processingText(p: CatProduct): string | null {
  const l = L(p);
  if (!l) return null;
  const r = range(l.processingFeeBpsMin, l.processingFeeBpsMax, pct);
  if (r) return `${r} of the loan amount`;
  const f = l.fees.find((x) => /processing/i.test(x));
  return f ? f.replace(/^[^:]*:\s*/, '') : null;
}
function prepayLines(p: CatProduct): string[] | null {
  const l = L(p);
  if (!l) return null;
  const out: string[] = [];
  if (l.prepaymentTerms) out.push(`Prepayment: ${sentence(l.prepaymentTerms)}`);
  if (l.partPaymentRules) out.push(`Part-payment: ${sentence(l.partPaymentRules)}`);
  if (l.foreclosureTerms) out.push(`Foreclosure: ${sentence(l.foreclosureTerms)}`);
  if (l.foreclosureChargeBps !== null && !l.foreclosureTerms)
    out.push(`Foreclosure charge: ${pct(l.foreclosureChargeBps)} of the amount prepaid`);
  if (!out.length)
    for (const f of l.fees) if (/pre-?pay|foreclos|part[- ]?pay|pre-?clos/i.test(f)) out.push(f);
  return out.length ? [...new Set(out)] : null;
}
function eligibilityLines(p: CatProduct): string[] | null {
  const out: string[] = [];
  const l = L(p);
  const i = I(p);
  if (l) {
    const age = range(l.minAge, l.maxAge, String);
    if (age) out.push(`Age: ${age} years`);
    if (l.minMonthlyIncomeMinor !== null && l.minMonthlyIncomeMinor > 0)
      out.push(`Minimum monthly income: ${money(l.minMonthlyIncomeMinor)}`);
    if (l.minCreditScore !== null) out.push(`Minimum credit score: ${l.minCreditScore}`);
    if (l.employmentTypes.length)
      out.push(`Employment: ${l.employmentTypes.map(human).join(', ')}`);
    if (l.minWorkExperienceMonths !== null)
      out.push(`Work experience: at least ${months(l.minWorkExperienceMonths)}`);
    if (l.minBusinessVintageMonths !== null)
      out.push(`Business vintage: at least ${months(l.minBusinessVintageMonths)}`);
    if (l.eligibilityNotes) out.push(sentence(l.eligibilityNotes));
  }
  if (i) {
    const age = range(i.minEntryAge, i.maxEntryAge, String);
    if (age) out.push(`Entry age: ${age} years`);
  }
  return out.length ? out : null;
}
function coverText(p: CatProduct): string | null {
  const i = I(p);
  return i ? range(i.minCoverMinor, i.maxCoverMinor, money) : null;
}
function premiumText(p: CatProduct): string | null {
  const i = I(p);
  if (!i || i.premiumFromMinor === null) return null;
  const src = i.premiumSource
    ? ` (source: ${i.premiumSource}${i.premiumAsOf ? `, as of ${i.premiumAsOf}` : ''})`
    : '';
  return `from ${money(i.premiumFromMinor)} a year${src}, indicative, not a quote`;
}
function csrText(p: CatProduct): string | null {
  const i = I(p);
  if (!i || i.csrBps === null) return null;
  return `${pct(i.csrBps)}${i.csrYear !== null ? ` for FY ${i.csrYear}` : ' (year not published)'}${i.csrSource ? ` (source: ${i.csrSource})` : ''}`;
}

const ASPECTS: Aspect[] = [
  {
    key: 'prepayment',
    label: 'Prepayment and foreclosure',
    v: 'LOAN',
    rx: /pre-?pay|foreclos|pre-?clos|part[- ]?pay|close (?:the |my |a )?loan early|early (?:repayment|closure)/,
    value: (p) => prepayLines(p)?.join('; ') ?? null,
    detail: prepayLines,
    metric: (p) => L(p)?.foreclosureChargeBps ?? null,
    better: 'low',
  },
  {
    key: 'processing',
    label: 'Processing fee',
    v: 'LOAN',
    rx: /processing|admin(?:istrative)? (?:fee|charge)|upfront (?:fee|charge)/,
    value: processingText,
    metric: (p) => L(p)?.processingFeeBpsMin ?? null,
    better: 'low',
  },
  {
    key: 'fees',
    label: 'Fees and charges',
    v: 'LOAN',
    rx: /\bfees?\b|\bcharges?\b|hidden cost|penalt|late payment|bounce|\bgst\b/,
    value: (p) => {
      const pf = processingText(p);
      const rest = (L(p)?.fees ?? []).filter((f) => !/^processing/i.test(f));
      const parts = [
        pf && `Processing fee: ${pf}`,
        ...rest.slice(0, 4),
        L(p)?.otherCharges && `Other: ${sentence(L(p)!.otherCharges!)}`,
      ].filter(Boolean) as string[];
      return parts.length ? parts.join('; ') : null;
    },
    detail: (p) => {
      const pf = processingText(p);
      const rest = (L(p)?.fees ?? []).filter((f) => !/^processing/i.test(f));
      const parts = [
        pf && `Processing fee: ${pf}`,
        ...rest,
        L(p)?.otherCharges && `Other charges: ${sentence(L(p)!.otherCharges!)}`,
      ].filter(Boolean) as string[];
      return parts.length ? parts : null;
    },
  },
  {
    key: 'score',
    label: 'Minimum credit score',
    v: 'LOAN',
    rx: /credit score|cibil|bureau score|credit history|low score|bad score|poor score/,
    value: (p) => (L(p)?.minCreditScore != null ? String(L(p)!.minCreditScore) : null),
    metric: (p) => L(p)?.minCreditScore ?? null,
    better: 'low',
  },
  {
    key: 'income',
    label: 'Minimum monthly income',
    v: 'LOAN',
    rx: /\bincome\b|\bsalary\b|\bearn/,
    value: (p) =>
      L(p)?.minMonthlyIncomeMinor != null ? money(L(p)!.minMonthlyIncomeMinor!) : null,
    metric: (p) => L(p)?.minMonthlyIncomeMinor ?? null,
    better: 'low',
  },
  {
    key: 'documents',
    label: 'Documents required',
    rx: /document|\bpapers?\b|\bdocs?\b|\bproofs?\b|\bkyc\b|dastave[zj]|kagaz|paperwork/,
    value: (p) => (p.documents.length ? p.documents.join('; ') : null),
    detail: (p) => (p.documents.length ? p.documents : null),
  },
  {
    key: 'eligibility',
    label: 'Eligibility',
    rx: /eligib|qualif|criteria|who can (?:apply|take|get|buy)|requirements?|patra?ta|self[- ]?employed|salaried/,
    value: (p) => eligibilityLines(p)?.join('; ') ?? null,
    detail: eligibilityLines,
  },
  {
    key: 'disbursal',
    label: 'Disbursal time',
    v: 'LOAN',
    rx: /disburs|how (?:fast|quickly|soon)|turnaround|\btat\b|how long (?:does it|will it|to) (?:take|get)|same day|instant/,
    value: (p) => {
      const l = L(p);
      if (!l) return null;
      const parts = [
        l.disbursalHours !== null ? `typically within ${l.disbursalHours} hours of approval` : null,
        l.instant ? 'instant / digital process' : null,
      ].filter(Boolean);
      return parts.length ? parts.join('; ') : null;
    },
    metric: (p) => L(p)?.disbursalHours ?? null,
    better: 'low',
  },
  {
    key: 'rate',
    label: 'Interest rate',
    v: 'LOAN',
    rx: /interest|\brates?\b|\broi\b|\bapr\b|byaa?j|\bsood\b|\bdar\b/,
    value: rateText,
    detail: (p) => {
      const r = rateText(p);
      if (!r) return null;
      const out = [`Interest rate: ${r} (indicative; the lender sets your rate)`];
      for (const sl of L(p)!.rateSlabs.slice(0, 5))
        out.push(
          `Credit score ${range(sl.minScore, sl.maxScore, String) ?? 'any'}: ${pct(sl.rateBps)}`,
        );
      return out;
    },
    metric: (p) => L(p)?.minRateBps ?? null,
    better: 'low',
  },
  {
    key: 'amount',
    label: 'Loan amount',
    v: 'LOAN',
    rx: /loan amount|how much (?:can|could|will) (?:i|we|you) (?:borrow|get)|\bborrow|maximum loan|minimum loan|\bamount\b|loan size|how big|how much loan/,
    value: (p) => (L(p) ? range(L(p)!.minAmountMinor, L(p)!.maxAmountMinor, money) : null),
    metric: (p) => L(p)?.maxAmountMinor ?? null,
    better: 'high',
  },
  {
    key: 'tenure',
    label: 'Tenure',
    v: 'LOAN',
    rx: /tenure|repayment period|how long|\bterm\b|how many (?:years|months)|duration|repay(?:ment)? (?:time|over)/,
    value: (p) => (L(p) ? tenureText(L(p)!.minTenureMonths, L(p)!.maxTenureMonths) : null),
    metric: (p) => L(p)?.maxTenureMonths ?? null,
    better: 'high',
  },
  {
    key: 'age',
    label: 'Age',
    v: 'LOAN',
    rx: /\bage\b|how old|senior|retired|pensioner/,
    value: (p) =>
      L(p) ? (range(L(p)!.minAge, L(p)!.maxAge, (x) => `${x}`)?.concat(' years') ?? null) : null,
    metric: (p) => L(p)?.maxAge ?? null,
    better: 'high',
  },
  {
    key: 'cities',
    label: 'Cities',
    v: 'LOAN',
    rx: /\bcit(?:y|ies)\b|\blocations?\b|available in|\bwhere\b/,
    value: (p) => {
      const c = L(p)?.supportedCities ?? [];
      return c.length ? c.slice(0, 15).join(', ') : null;
    },
  },
  {
    key: 'ltv',
    label: 'Maximum loan-to-value',
    v: 'LOAN',
    rx: /loan[- ]to[- ]value|\bltv\b|\bmargin\b/,
    value: (p) => (L(p)?.maxLtvBps != null ? pct(L(p)!.maxLtvBps!) : null),
    metric: (p) => L(p)?.maxLtvBps ?? null,
    better: 'high',
  },
  {
    key: 'moratorium',
    label: 'Moratorium',
    v: 'LOAN',
    rx: /moratorium|repayment holiday/,
    value: (p) => (L(p)?.moratoriumMonths != null ? months(L(p)!.moratoriumMonths!) : null),
  },
  // insurance
  {
    key: 'csr',
    label: 'Claim settlement ratio',
    v: 'INSURANCE',
    rx: /claim settlement|\bcsr\b|settlement ratio|claims? ratio/,
    value: csrText,
    metric: (p) => I(p)?.csrBps ?? null,
    better: 'high',
  },
  {
    key: 'waiting',
    label: 'Waiting period',
    v: 'INSURANCE',
    rx: /waiting period|wait(?:ing)? time|pre-?existing|\bped\b/,
    value: (p) => {
      const i = I(p);
      if (!i) return null;
      const parts = [
        i.waitingPeriodDays != null ? `${i.waitingPeriodDays} days initial waiting period` : null,
        i.pedWaitingMonths != null
          ? `${i.pedWaitingMonths} months for pre-existing diseases`
          : null,
        i.specificDiseaseWaitingMonths != null
          ? `${i.specificDiseaseWaitingMonths} months for specific diseases`
          : null,
        i.maternityWaitingMonths != null
          ? `${i.maternityWaitingMonths} months for maternity`
          : null,
      ].filter(Boolean);
      return parts.length ? parts.join('; ') : null;
    },
    metric: (p) => I(p)?.waitingPeriodDays ?? null,
    better: 'low',
  },
  {
    key: 'network',
    label: 'Network',
    v: 'INSURANCE',
    rx: /network|hospitals?|garages?|cashless/,
    value: (p) => {
      const i = I(p);
      if (!i) return null;
      const parts = [
        i.networkHospitalCount !== null
          ? `${i.networkHospitalCount.toLocaleString('en-IN')} network hospitals`
          : null,
        i.networkGarageCount !== null
          ? `${i.networkGarageCount.toLocaleString('en-IN')} network garages`
          : null,
      ].filter(Boolean);
      return parts.length ? parts.join('; ') : null;
    },
    metric: (p) => I(p)?.networkHospitalCount ?? I(p)?.networkGarageCount ?? null,
    better: 'high',
  },
  {
    key: 'riders',
    label: 'Riders and add-ons',
    v: 'INSURANCE',
    rx: /riders?|add-?ons?|optional covers?|extra covers?/,
    value: (p) => {
      const all = [...p.riders.map((r) => r.label), ...(I(p)?.addOns ?? []).map((a) => a.label)];
      return all.length ? all.join(', ') : null;
    },
    detail: (p) => {
      const lines = [
        ...p.riders.map(
          (r) =>
            `${r.label}${r.optional ? ' (optional rider)' : ' (built in)'}${r.description ? `: ${sentence(r.description)}` : ''}`,
        ),
        ...(I(p)?.addOns ?? []).map(
          (a) =>
            `${a.label} (optional add-on)${a.description ? `: ${sentence(a.description)}` : ''}`,
        ),
      ];
      return lines.length ? lines : null;
    },
  },
  {
    key: 'zerodep',
    label: 'Zero depreciation',
    v: 'INSURANCE',
    rx: /zero[- ]?dep(?:reciation)?|nil[- ]?dep(?:reciation)?|bumper[- ]to[- ]bumper/,
    value: (p) => {
      const i = I(p);
      if (!i) return null;
      const addOn = [...i.addOns.map((a) => a.label), ...p.riders.map((r) => r.label)].find((l) =>
        /zero[- ]?dep|nil[- ]?dep|depreciation/i.test(l),
      );
      if (addOn) return `available as an optional add-on (${addOn})`;
      if (i.zeroDepAvailable === true) return 'available';
      if (i.zeroDepAvailable === false) return 'not available';
      return null;
    },
  },
  {
    key: 'maternity',
    label: 'Maternity cover',
    v: 'INSURANCE',
    rx: /maternity|pregnan|child ?birth|delivery|new ?born/,
    value: (p) => {
      const i = I(p);
      if (!i || i.maternityCovered === null) return null;
      if (!i.maternityCovered) return 'not covered';
      return `covered${i.maternityWaitingMonths != null ? ` after a ${i.maternityWaitingMonths}-month waiting period` : ''}`;
    },
  },
  {
    key: 'exclusions',
    label: 'Exclusions',
    v: 'INSURANCE',
    rx: /exclu|not covered|what(?:'s| is)?n'?t covered|what is not covered/,
    value: (p) => (I(p)?.exclusions.length ? I(p)!.exclusions.slice(0, 6).join('; ') : null),
    detail: (p) => (I(p)?.exclusions.length ? I(p)!.exclusions : null),
  },
  {
    key: 'copay',
    label: 'Co-payment',
    v: 'INSURANCE',
    rx: /co-?pay|deductible/,
    value: (p) => (I(p)?.copayPercent != null ? `${I(p)!.copayPercent}%` : null),
    metric: (p) => I(p)?.copayPercent ?? null,
    better: 'low',
  },
  {
    key: 'roomrent',
    label: 'Room rent limit',
    v: 'INSURANCE',
    rx: /room rent/,
    value: (p) => I(p)?.roomRent ?? null,
  },
  {
    key: 'ncb',
    label: 'No-claim bonus',
    v: 'INSURANCE',
    rx: /no[- ]claims? bonus|\bncb\b/,
    value: (p) => (I(p)?.ncbBps != null ? pct(I(p)!.ncbBps!) : null),
  },
  {
    key: 'claim',
    label: 'Claim process',
    v: 'INSURANCE',
    rx: /\bclaims?\b/,
    value: (p) => (I(p)?.claimProcess ? sentence(I(p)!.claimProcess!) : null),
  },
  {
    key: 'renewal',
    label: 'Renewal',
    v: 'INSURANCE',
    rx: /renew/,
    value: (p) => {
      const i = I(p);
      if (!i) return null;
      const parts = [
        i.renewalTerms && sentence(i.renewalTerms),
        i.lifelongRenewal === true ? 'lifelong renewal available' : null,
      ].filter(Boolean);
      return parts.length ? parts.join('; ') : null;
    },
  },
  {
    key: 'freelook',
    label: 'Free-look period',
    v: 'INSURANCE',
    rx: /free[- ]?look|cancel/,
    value: (p) => (I(p)?.freeLookDays != null ? `${I(p)!.freeLookDays} days` : null),
  },
  {
    key: 'premium',
    label: 'Premium',
    v: 'INSURANCE',
    rx: /premium|\bprice\b|\bcosts?\b|cheap|afford|how much (?:does|will|is) (?:it|the policy|the plan)/,
    value: (p) =>
      premiumText(p) ??
      (I(p)
        ? 'no premium figure is published here; your premium depends on age, cover, city and health, so use the insurance quote tool for an actual quote'
        : null),
    metric: (p) => I(p)?.premiumFromMinor ?? null,
    better: 'low',
  },
  {
    key: 'cover',
    label: 'Cover (sum insured)',
    v: 'INSURANCE',
    rx: /sum (?:insured|assured)|coverage|cover amount|how much cover|(?:maximum|minimum|max|min|highest|lowest|biggest|largest|most) cover|\bidv\b|cover (?:up ?to|range|of)|\bcover\b(?! (?:plans?|policy|insurance))/,
    value: coverText,
    metric: (p) => I(p)?.maxCoverMinor ?? null,
    better: 'high',
  },
  {
    key: 'entryage',
    label: 'Entry age',
    v: 'INSURANCE',
    rx: /\bage\b|how old|senior|elderly|parents|old age|retired/,
    value: (p) =>
      I(p)
        ? (range(I(p)!.minEntryAge, I(p)!.maxEntryAge, (x) => `${x}`)?.concat(' years') ?? null)
        : null,
    metric: (p) => I(p)?.maxEntryAge ?? null,
    better: 'high',
  },
  {
    key: 'policyterm',
    label: 'Policy term',
    v: 'INSURANCE',
    rx: /policy term|tenure|how long|duration|\bterm\b(?! (?:insurance|plans?|life|cover|policy))/,
    value: (p) =>
      I(p)
        ? (range(I(p)!.minTermYears, I(p)!.maxTermYears, (x) => `${x}`)?.concat(' years') ?? null)
        : null,
    metric: (p) => I(p)?.maxTermYears ?? null,
    better: 'high',
  },
  {
    key: 'benefits',
    label: 'Key benefits',
    rx: /benefits?|features?|highlights?|advantages?|what(?:'s| is) (?:good|special)|\bperks?\b|why (?:choose|pick)/,
    value: (p) => (p.benefits.length ? p.benefits.slice(0, 4).join('; ') : null),
    detail: (p) => (p.benefits.length ? p.benefits : null),
  },
];

const FEE_WORDS =
  /\b(annual|joining|late|bounce|cash advance|stamp|legal|valuation|technical|renewal|documentation|conversion|switch|statement|replacement|penal)\b/;

/** "What is the annual fee of credit cards?": only the fee lines that name it, not every charge. */
function focusFees(a: Aspect, text: string): Aspect {
  const m = a.key === 'fees' ? FEE_WORDS.exec(text) : null;
  if (!m) return a;
  const word = m[1]!;
  const pick = (p: CatProduct) => {
    const lines = [
      ...(L(p)?.fees ?? []),
      ...(L(p)?.otherCharges ? [L(p)!.otherCharges!] : []),
    ].filter((f) => new RegExp(`\\b${word}`, 'i').test(f));
    return lines.length ? lines.map(sentence) : null;
  };
  const label = `${word.charAt(0).toUpperCase()}${word.slice(1)} fee`;
  return { ...a, label, value: (p) => pick(p)?.join('; ') ?? null, detail: pick };
}

function detectAspects(text: string, vertical: Vertical | null): Aspect[] {
  const t = text.normalize('NFKC').toLowerCase();
  const out: Aspect[] = [];
  for (const a of ASPECTS) {
    if (vertical && a.v && a.v !== vertical) continue;
    if (!a.rx.test(t)) continue;
    // "processing fee" is also a fee; "claim settlement ratio" is also about claims: keep the specific one only
    if (a.key === 'fees' && out.some((x) => x.key === 'processing' || x.key === 'prepayment'))
      continue;
    if (a.key === 'claim' && out.some((x) => x.key === 'csr')) continue;
    // "does it cover maternity?": the specific benefit, not the sum insured
    if (a.key === 'cover' && out.some((x) => x.key === 'maternity')) continue;
    if (a.key === 'tenure' && out.some((x) => x.key === 'disbursal')) continue;
    if (
      a.key === 'eligibility' &&
      out.some((x) => ['age', 'income', 'score'].includes(x.key)) &&
      !/eligib|criteria|patra?ta/.test(t)
    )
      continue;
    if (['age', 'income', 'score'].includes(a.key) && out.some((x) => x.key === 'eligibility'))
      continue;
    out.push(a);
  }
  // "zero depreciation add-on": the specific add-on, not the whole add-on list
  const zd = out.some((x) => x.key === 'zerodep');
  // a bare superlative about cost means rate (loans) or premium (insurance)
  return out.filter((x) => !(zd && x.key === 'riders')).slice(0, 3);
}

const LOW =
  /\b(?:lowest|cheapest|least|minimum|smallest|lower|cheaper|shortest|fastest|quickest|low|cheap|min)\b/;
const HIGH = /\b(?:highest|maximum|most|largest|biggest|longest|higher|bigger|max|high|top|best)\b/;
/** A ranking question. "maximum"/"minimum" alone usually name an attribute ("minimum age"), so they need "which". */
const SUPERLATIVE =
  /\b(?:lowest|cheapest|least|smallest|shortest|fastest|quickest|highest|most|largest|biggest|longest|best|top)\b|\b(?:which|what)\b.{0,40}\b(?:has|have|offers?|gives?|with) (?:the )?(?:maximum|minimum|max|min)\b/;

// ───────────────────────────── entity resolution ─────────────────────────────

interface Resolved {
  products: CatProduct[];
  provider: { name: string; slug: string | null; products: CatProduct[] } | null;
  category: CatCategory | null;
  vertical: Vertical | null;
}

const FILLER = new Set(
  'insurance plan policy loan the of and for a an with by to in on bank finance financial'.split(
    ' ',
  ),
);
/** Ordinary English words that are also brand names: they name the brand only when written capitalised. */
const COMMON_BRAND_WORDS = new Set(['care', 'star', 'digit', 'max', 'first', 'aditya']);
function brandNamed(provider: string, text: string, have: Set<string>): boolean {
  const d = distinctive(provider, PROVIDER_GENERIC);
  if (!d.length) return false;
  return d.every(
    (w) =>
      have.has(w) &&
      (!COMMON_BRAND_WORDS.has(w) ||
        new RegExp(`\\b${w.charAt(0).toUpperCase()}${w.slice(1)}`, '').test(text) ||
        new RegExp(`\\b${w.toUpperCase()}\\b`).test(text)),
  );
}

function resolve(text: string, snap: CatalogSnapshot, strict: boolean): Resolved {
  const have = wordSet(text);
  const lower = ` ${words(text).join(' ')} `;
  const category = detectCategory(text, snap.categories);
  const vertical = (category?.vertical as Vertical | undefined) ?? detectVertical(text);

  // products: share of the distinctive words of a product's name that the message contains
  type Cand = { p: CatProduct; hit: number; share: number; full: boolean };
  const cands: Cand[] = [];
  for (const p of snap.products) {
    // product names usually start with the brand: the brand alone names the lender, not one product
    const brand = new Set(distinctive(p.provider, PROVIDER_GENERIC));
    const d = distinctive(p.name, GENERIC).filter((w) => !brand.has(w) && !ASPECT_WORDS.has(w));
    const full = lower.includes(` ${words(p.name).join(' ')} `);
    const hit = d.filter((w) => have.has(w)).length;
    const share = d.length ? hit / d.length : 0;
    if (full || (hit >= 1 && share >= 0.5) || hit >= 2)
      cands.push({ p, hit: full ? 99 : hit, share, full });
  }
  let products: CatProduct[] = [];
  if (cands.length) {
    let pool = cands;
    // a brand named in the question ("HDFC ERGO Optima Secure", "Tata AIG travel guard") rules out look-alike plan
    // names of other brands (Star "Family Health Optima", Bajaj "Health Guard")
    const named = new Set(
      snap.products.map((p) => p.provider).filter((prov) => brandNamed(prov, text, have)),
    );
    // ...unless the question carries that other plan's whole name ("compare Care Supreme with Optima Secure")
    const wholeName = (p: CatProduct) => {
      const brand = new Set(distinctive(p.provider, PROVIDER_GENERIC));
      const ws = words(p.name)
        .map(sing)
        .filter((w) => w.length >= 3 && !brand.has(w));
      return ws.length > 0 && ws.every((w) => have.has(w));
    };
    if (named.size) pool = pool.filter((c) => named.has(c.p.provider) || wholeName(c.p));
    if (category) {
      const inCat = pool.filter((c) => c.p.category.key === category.key);
      pool = inCat; // "credit score for a car loan" must never resolve to a product in another category
    }
    if (strict) pool = pool.filter((c) => c.full || c.hit >= 2);
    if (pool.length) {
      const best = Math.max(...pool.map((c) => c.hit));
      // one strong match each for "compare A and B"; otherwise the best-scoring ones
      products = pool
        .filter(
          (c) =>
            c.hit === best ||
            (c.hit >= 2 && c.share === 1) ||
            (COMPARE.test(text.toLowerCase()) && c.share >= 0.5),
        )
        .sort((a, z) => z.hit - a.hit || z.share - a.share || a.p.slug.localeCompare(z.p.slug))
        .map((c) => c.p);
      // equally good name matches ("Tata AIG travel guard plus": Accident Guard vs Travel ... Plus): the plan whose
      // category words (travel, accident, health...) the question also uses wins
      if (products.length > 1 && !COMPARE.test(text.toLowerCase())) {
        const ctx = (p: CatProduct) =>
          words(p.name)
            .map(sing)
            .filter((w) => GENERIC.has(w) && !FILLER.has(w) && have.has(w)).length;
        const top = Math.max(...products.map(ctx));
        if (top > 0) products = products.filter((p) => ctx(p) === top);
      }
    }
  }

  // providers
  let provider: Resolved['provider'] = null;
  if (!products.length) {
    const byProv = new Map<string, CatProduct[]>();
    for (const p of snap.products) byProv.set(p.provider, [...(byProv.get(p.provider) ?? []), p]);
    const found: { name: string; hit: number }[] = [];
    for (const name of byProv.keys()) {
      const d = distinctive(name, PROVIDER_GENERIC).filter((w) => w.length >= 4 && !GENERIC.has(w));
      const hit = d.filter((w) => have.has(w)).length;
      const full = lower.includes(` ${words(name).join(' ')} `);
      if (!full && (hit === 0 || hit / d.length < 0.5)) continue;
      found.push({ name, hit: full ? 99 : hit });
    }
    // one brand, several companies (HDFC Bank / HDFC ERGO / HDFC Life): the one that offers the asked category or
    // vertical wins, so "HDFC car insurance" is never answered with the bank's loans
    const offers = (name: string, f: (p: CatProduct) => boolean) => byProv.get(name)!.some(f);
    const inCat = category
      ? found.filter((c) => offers(c.name, (p) => p.category.key === category.key))
      : [];
    const inVert = vertical
      ? found.filter((c) => offers(c.name, (p) => p.category.vertical === vertical))
      : [];
    const pool = inCat.length ? inCat : inVert.length ? inVert : found;
    let best: { name: string; hit: number } | null = null;
    for (const c of pool) if (!best || c.hit > best.hit) best = c;
    if (best) {
      const list = byProv.get(best.name)!;
      const inCat = category ? list.filter((p) => p.category.key === category.key) : list;
      provider = {
        name: best.name,
        slug: list[0]!.providerSlug,
        products: inCat.length ? inCat : list,
      };
    }
  }
  return { products, provider, category, vertical };
}

// ───────────────────────────── rendering ─────────────────────────────

const label = (p: CatProduct): string => `**${p.name}** (${p.provider})`;

function headline(p: CatProduct): string {
  if (p.loan) {
    const parts = [
      rateText(p) && `interest ${rateText(p)}`,
      range(p.loan.minAmountMinor, p.loan.maxAmountMinor, money) &&
        `amount ${range(p.loan.minAmountMinor, p.loan.maxAmountMinor, money)}`,
      range(p.loan.minTenureMonths, p.loan.maxTenureMonths, months) &&
        `tenure ${range(p.loan.minTenureMonths, p.loan.maxTenureMonths, months)}`,
    ].filter(Boolean);
    return parts.length ? parts.join('; ') : (p.summary ?? 'details on the product page');
  }
  const parts = [
    coverText(p) && `cover ${coverText(p)}`,
    p.insurance?.premiumFromMinor != null &&
      `premium from ${money(p.insurance.premiumFromMinor)} a year`,
    p.insurance?.csrBps != null && `claim settlement ratio ${pct(p.insurance.csrBps)}`,
  ].filter(Boolean);
  return parts.length ? parts.join('; ') : (p.summary ?? 'details on the product page');
}

function sourceLine(ps: CatProduct[]): string {
  const keys = [
    ...new Set(ps.map((p) => `${p.dataSource ?? 'provider-supplied terms'}|${p.asOf ?? ''}`)),
  ];
  if (keys.length === 1) {
    const [src, asOf] = keys[0]!.split('|');
    return `Source: ${src}${asOf ? `; as of ${asOf}` : ''}.`;
  }
  const dates = ps
    .map((p) => p.asOf)
    .filter((d): d is string => !!d)
    .sort();
  return `Source: each product's published terms${dates.length ? `; as of ${dates[0]} to ${dates[dates.length - 1]}` : ''}.`;
}

const cite = (p: CatProduct) => ({
  kind: 'PRODUCT',
  id: `product:${p.slug}`,
  url: `/products/${p.slug}`,
  title: p.name,
});
const catUrl = (c: CatCategory) =>
  `/${c.vertical === 'INSURANCE' ? 'insurance' : 'loans'}/${c.key}`;
const article = (w: string) => (/^[aeiou]/i.test(w) ? 'an' : 'a');
const footer = (vertical: Vertical | null): string =>
  vertical === 'INSURANCE'
    ? 'Figures are indicative and are not a quote or an offer; read the policy wording before buying. This is general information, not insurance advice.'
    : 'Figures are indicative and are not an offer; the lender decides your actual terms. This is general information, not financial advice.';

/** The question minus the words that name the product, lender or category, so "Family Health Cover" is not a "cover" question. */
function aspectText(text: string, r: Resolved, snap: CatalogSnapshot): string {
  let t = text.normalize('NFKC').toLowerCase();
  for (const [key, rx] of CATEGORY_ALIASES)
    if (snap.categories.some((c) => c.key === key)) t = t.replace(new RegExp(rx.source, 'g'), ' ');
  const drop = new Set<string>();
  for (const p of r.products)
    for (const w of words(p.name))
      if (!['loan', 'plan', 'policy', 'insurance'].includes(w)) drop.add(w);
  if (r.provider) for (const w of words(r.provider.name)) drop.add(w);
  for (const w of drop) t = t.replace(new RegExp(`\\b${w}s?\\b`, 'g'), ' ');
  return t.replace(/\s{2,}/g, ' ');
}

// ───────────────────────────── the tool ─────────────────────────────

const DEFINITION =
  /\b(?:mean|means|meaning|define|definition|explain|what is meant|stand for|stands for)\b|\bdifference between\b(?!.*\b(?:loans?|plans?|policies|policy|cards?)\b.*\band\b)/;
const DEF_PREFIX =
  /^\s*(?:what(?:'s| is| are| does)|whats)\s+(?!the\b|my\b|your\b|all\b|any\b|some\b)(.*)$/i;
const NON_GLOSSARY_NEXT =
  /^(?:(?:a|an)\s+)?(?:documents?|docs|papers|eligibility|criteria|fees|charges|rates?|interest|options|plans|products|loans|policies|benefits|features|requirements|lowest|highest|cheapest|maximum|minimum|best|processing|tenure|premiums?|cover|exclusions|riders|waiting)\b/i;

const COMPARE =
  /\bcompare\b|\bcomparison\b|\bvs\.?\b|\bversus\b|\bdifference between\b|\bside by side\b/;
const LIST =
  /\b(?:show|list|find|display|options?|offers?|available|what (?:are the )?(?:loans|plans|policies|products|options)|which (?:loans|plans|policies|products|cards)|all (?:the )?(?:loans|plans|policies|products)|tell me about|do you (?:have|offer)|what do you (?:have|offer)|types? of)\b/;
const FOLLOW_UP =
  /^\s*(?:and|what about|how about|also|its|their|it|this|that|those|these|them|same for|for that|for it|ok(?:ay)?,?)\b/i;
const REFERS_BACK =
  /\bwhich one\b|\b(?:of|among|from) (?:these|them|those|the above)\b|\bout of (?:these|them|those)\b/i;
const FOR_X = /\bfor (?:an? |the |my |our )?((?:[a-z0-9-]+ ){0,3}[a-z0-9-]+)\s*\??\s*$/i;

interface Ctx {
  previousUser: string | null;
  advice: boolean;
}

/**
 * Returns null when the message is not a catalogue question this tool can answer from structured data, so the normal
 * guardrails and grounded retrieval run instead (glossary definitions, process questions, unknown entities...).
 */
export function catalogAnswer(
  message: string,
  snap: CatalogSnapshot,
  ctx: Ctx,
): CatalogReply | null {
  if (!snap.products.length) return null;
  const text = message.replace(/\[(?:PAN|AADHAAR|PHONE|EMAIL|CARD|OTP|ACCOUNT)\]/g, ' ').trim();
  const t = text.toLowerCase();

  // a named product or lender we do not hold must never be answered with someone else's figures
  const evidence = [
    ...snap.products.flatMap((p) => [p.name, p.provider, p.category.name]),
    'Fincaploan',
    ...snap.products.flatMap((p) => p.loan?.supportedCities ?? []),
  ].join(' ');
  const stranger = unknownEntity(text, evidence);
  if (stranger) {
    // "Paytm personal loan rate": say plainly that the provider is not listed, and show what is listed in that category
    // only when the unknown name is used as a provider ("Paytm personal loan"), not a city or anything else
    const asProvider = new RegExp(
      `\\b${stranger.replace(/[^A-Za-z0-9]/g, '.')}(?:'s)?\\s+(?:[a-z-]+\\s+){0,2}(?:loans?|insurance|bank|finance|policy|plans?|cover)\\b`,
      'i',
    );
    const cat = asProvider.test(text) ? detectCategory(text, snap.categories) : null;
    const scope = cat ? snap.products.filter((p) => p.category.key === cat.key) : [];
    if (!cat || !scope.length) return null;
    const at = text.indexOf(stranger);
    const phrase = (
      /^[A-Z][\w&-]*(?:\s+[A-Z][\w&-]*){0,5}/.exec(text.slice(at))?.[0] ?? stranger
    ).trim();
    const listed = listCategory(scope, cat.name, cat, false);
    return {
      ...listed,
      behaviour: 'answer',
      intent: 'provider_not_listed',
      text: `I don't have published details for "${phrase}" on Fincaploan, so I can't give its figures. ${listed.text}`,
    };
  }

  const superlative = SUPERLATIVE.test(t);
  const compare = COMPARE.test(t);
  const listy = LIST.test(t);
  const strict = ctx.advice || superlative;
  let r = resolve(text, snap, strict && !compare);
  const aspectsHere = detectAspects(aspectText(text, r, snap), r.vertical);

  const nothingNamed = !r.products.length && !r.provider && !r.category;
  if (nothingNamed && ctx.previousUser && (aspectsHere.length || FOLLOW_UP.test(text) || compare)) {
    const prev = resolve(ctx.previousUser, snap, false);
    // "which insurer has the highest CSR?" asks across the catalogue, whatever was asked before; a superlative carries
    // a previous category only when it plainly refers back ("which one is cheapest?", "and the lowest among these?")
    if (
      superlative
        ? !prev.products.length &&
          !prev.provider &&
          !!prev.category &&
          (FOLLOW_UP.test(text) || REFERS_BACK.test(text))
        : prev.products.length || prev.provider || prev.category
    ) {
      r = prev;
    }
  }

  // definitions ("what is IDV?", "what does waiting period mean in health insurance?") belong to the glossary
  if (!r.products.length && !r.provider) {
    if (DEFINITION.test(t)) return null;
    const m = DEF_PREFIX.exec(text);
    if (
      m &&
      !superlative &&
      !NON_GLOSSARY_NEXT.test(m[1]!) &&
      !detectCategory(m[1]!.split(/\s+/).slice(0, 3).join(' '), snap.categories)
    )
      return null;
  }

  const vertical =
    r.products[0]?.category.vertical ?? r.provider?.products[0]?.category.vertical ?? r.vertical;
  const aspects = detectAspects(aspectText(text, r, snap), vertical).map((a) => focusFees(a, t));

  // ── two or more named products: comparison ──
  if (r.products.length >= 2 && (compare || !aspects.length || ctx.advice))
    return compareProducts(r.products.slice(0, 4), aspects, ctx.advice);

  // ── named product(s) ──
  if (r.products.length) {
    const ps = r.products.slice(0, 4);
    if (!aspects.length)
      return ps.length === 1 ? overview(ps[0]!, ctx.advice) : compareProducts(ps, [], ctx.advice);
    return productFacts(ps, aspects, ctx.advice);
  }

  // ── a provider ──
  if (r.provider) return providerAnswer(r.provider, aspects, ctx.advice);

  // ── two categories ("gold loan or personal loan?") ──
  const twoCats = CATEGORY_ALIASES.filter(([, rx]) => rx.test(t))
    .map(([key]) => snap.categories.find((c) => c.key === key))
    .filter((c): c is CatCategory => !!c)
    .filter((c, i, all) => all.findIndex((x) => x.key === c.key) === i)
    // "home loan balance transfer" is one category, not two
    .filter(
      (c, _, all) =>
        !(c.key === 'home_loan' && all.some((x) => x.key === 'home_loan_balance_transfer')),
    );
  if (twoCats.length >= 2)
    return categoriesSideBySide(twoCats.slice(0, 3), snap, aspects, ctx.advice);

  // ── a category (or a whole vertical) ──
  const scope = r.category
    ? snap.products.filter((p) => p.category.key === r.category!.key)
    : r.vertical
      ? snap.products.filter((p) => p.category.vertical === r.vertical)
      : [];
  if (!r.category && !r.vertical) return null;
  if (!r.category) {
    // "what loans do you offer?": only an overview of categories; a fact question without a category goes to retrieval
    if (aspects.length && !superlative) return null;
    if (!aspects.length) return listy ? categoriesOverview(snap, r.vertical!) : null;
  }
  const catName = r.category?.name ?? (r.vertical === 'INSURANCE' ? 'insurance plans' : 'loans');
  if (!scope.length)
    return {
      tool: 'catalog',
      behaviour: 'answer',
      intent: 'empty_category',
      text: `I couldn't find any ${catName} published on Fincaploan right now. Please check back later or browse the other categories.`,
      citations: [],
      actions: r.category
        ? [{ type: 'link', label: `Browse ${catName}`, url: catUrl(r.category) }]
        : [],
      quickReplies: [],
    };

  if (ctx.advice) return adviceNeutral(text, scope, catName, r.category, aspects);
  if (
    scope.length > 1 &&
    (superlative || (aspects.length === 1 && /\b(?:low|high|cheap|cheaper|lower|higher)\b/.test(t)))
  )
    return ranked(t, scope, catName, r.category, aspects);
  if (aspects.length) return categoryFacts(scope, catName, r.category, aspects);
  if (listy || compare || r.category) return listCategory(scope, catName, r.category, compare);
  return null;
}

// ───────────────────────────── answer builders ─────────────────────────────

function reply(
  intent: string,
  lines: string[],
  ps: CatProduct[],
  vertical: Vertical | null,
  extra: Partial<CatalogReply> = {},
): CatalogReply {
  const shown = ps.slice(0, 8);
  const figures = lines.some((l) => /[%₹]|\d/.test(l));
  const body = [...lines, '', ...(figures ? [sourceLine(shown)] : []), footer(vertical)].join('\n');
  const cats = [...new Map(shown.map((p) => [p.category.key, p.category])).values()];
  return {
    tool: 'catalog',
    behaviour: 'answer',
    intent,
    text: body.replace(/\n{3,}/g, '\n\n'),
    citations: shown.slice(0, 6).map(cite),
    actions: [
      ...(shown.length >= 2
        ? [
            {
              type: 'link' as const,
              label: 'Compare these',
              url: `/compare?slugs=${shown
                .slice(0, 4)
                .map((p) => p.slug)
                .join(',')}`,
            },
          ]
        : []),
      ...(cats.length === 1
        ? [{ type: 'link' as const, label: `See all ${cats[0]!.name}`, url: catUrl(cats[0]!) }]
        : []),
    ],
    quickReplies: [],
    ...extra,
  };
}

function quickFor(ps: CatProduct[], cat: CatCategory | null, done: string[]): string[] {
  const out: string[] = [];
  const vertical = ps[0]?.category.vertical ?? (cat?.vertical as Vertical | undefined);
  const c = cat ?? ps[0]?.category ?? null;
  if (ps.length === 1) {
    const p = ps[0]!;
    if (vertical === 'LOAN') {
      if (!done.includes('fees')) out.push(`Fees and charges of ${p.name}`);
      if (!done.includes('eligibility')) out.push(`Eligibility for ${p.name}`);
      if (!done.includes('documents')) out.push(`Documents for ${p.name}`);
    } else {
      if (!done.includes('waiting')) out.push(`Waiting period of ${p.name}`);
      if (!done.includes('exclusions')) out.push(`Exclusions of ${p.name}`);
      if (!done.includes('riders')) out.push(`Riders with ${p.name}`);
    }
  } else if (ps.length >= 2 && !done.includes('compare'))
    out.push(`Compare ${ps[0]!.name} and ${ps[1]!.name}`);
  if (c && out.length < 3) {
    const n = c.name.toLowerCase();
    const pool =
      c.vertical === 'INSURANCE'
        ? [
            ['rank', `Which ${n} has the highest claim settlement ratio?`],
            ['waiting', `Waiting period of ${n} plans`],
            ['premium', `Lowest premium ${n}`],
          ]
        : [
            ['rank', `Which ${n} has the lowest interest rate?`],
            ['documents', `Documents needed for ${article(n)} ${n}`],
            ['eligibility', `Eligibility for ${article(n)} ${n}`],
          ];
    for (const [k, q] of pool) if (!done.includes(k!) && out.length < 3) out.push(q!);
  }
  if (vertical === 'LOAN' && out.length < 4) out.push('EMI for 5 lakh at 10% for 3 years');
  return out.slice(0, 4);
}

function overview(p: CatProduct, advice: boolean): CatalogReply {
  const lines: string[] = [];
  if (advice) lines.push(ADVICE_LEAD, '');
  lines.push(
    `${label(p)} is ${article(p.category.name)} ${p.category.name.toLowerCase()} on Fincaploan.${p.summary ? ` ${sentence(p.summary)}.` : ''}`,
  );
  const facts: string[] = [];
  if (p.loan) {
    const keys = ['rate', 'amount', 'tenure', 'processing', 'eligibility'];
    for (const k of keys) {
      const a = ASPECTS.find((x) => x.key === k)!;
      const v = a.value(p);
      if (v) facts.push(`- ${a.label}: ${v}`);
    }
  } else if (p.insurance) {
    for (const k of ['cover', 'premium', 'entryage', 'policyterm', 'waiting', 'csr', 'network']) {
      const a = ASPECTS.find((x) => x.key === k)!;
      const v = a.value(p);
      if (v) facts.push(`- ${a.label}: ${v}`);
    }
  }
  lines.push(...facts);
  if (p.benefits.length)
    lines.push(`- Key benefits: ${p.benefits.slice(0, 4).map(sentence).join('; ')}`);
  return reply('product_overview', lines, [p], p.category.vertical, {
    quickReplies: quickFor([p], null, []),
    actions: [{ type: 'link', label: `Open ${p.name}`, url: `/products/${p.slug}` }],
  });
}

function productFacts(ps: CatProduct[], aspects: Aspect[], advice: boolean): CatalogReply {
  const lines: string[] = advice ? [ADVICE_LEAD, ''] : [];
  const anyPublished = ps.some((p) => aspects.some((a) => a.value(p) !== null));
  if (ps.length === 1) {
    const p = ps[0]!;
    lines.push(`Here is what ${label(p)} publishes:`);
    for (const a of aspects) {
      const d = a.detail ? a.detail(p) : a.value(p) ? [a.value(p)!] : null;
      if (!d)
        lines.push(
          `- ${a.label}: ${NP} by the provider in our records. I won't guess; the provider or a callback can confirm it.`,
        );
      else if (d.length === 1)
        lines.push(
          d[0]!.toLowerCase().startsWith(a.label.toLowerCase())
            ? `- ${d[0]}`
            : `- ${a.label}: ${d[0]}`,
        );
      else {
        lines.push(`- ${a.label}:`);
        for (const x of d.slice(0, 10)) lines.push(`  - ${x}`);
      }
    }
  } else {
    lines.push(
      `Here is what the matching products publish (${aspects.map((a) => a.label.toLowerCase()).join(', ')}):`,
    );
    for (const p of ps) {
      const vals = aspects.map(
        (a) => `${aspects.length > 1 ? `${a.label}: ` : ''}${short(a.value(p) ?? NP, 320)}`,
      );
      lines.push(`- ${label(p)}: ${vals.join('; ')}`);
    }
  }
  return reply('product_fact', lines, ps, ps[0]!.category.vertical, {
    quickReplies: quickFor(
      ps,
      null,
      aspects.map((a) => a.key),
    ),
    ...(anyPublished ? {} : { intent: 'product_fact_not_published' }),
  });
}

function compareProducts(ps: CatProduct[], aspects: Aspect[], advice: boolean): CatalogReply {
  const vertical = ps[0]!.category.vertical;
  const keys = aspects.length
    ? aspects.map((a) => a.key)
    : vertical === 'LOAN'
      ? ['rate', 'amount', 'tenure', 'processing', 'prepayment']
      : ['cover', 'premium', 'entryage', 'waiting', 'csr', 'network'];
  const lines: string[] = advice ? [ADVICE_LEAD, ''] : [];
  lines.push(
    `Here are ${ps.map((p) => `**${p.name}**`).join(' and ')} side by side, from their published details:`,
  );
  for (const p of ps) {
    lines.push(`- ${label(p)}`);
    for (const k of keys) {
      const a = ASPECTS.find((x) => x.key === k)!;
      if (a.v && a.v !== p.category.vertical) continue;
      lines.push(`  - ${a.label}: ${short(a.value(p) ?? NP)}`);
    }
  }
  lines.push(
    '',
    'Which one suits you depends on your own needs; this comparison is not a recommendation.',
  );
  return reply('compare', lines, ps, vertical, {
    quickReplies: [
      ...quickFor([ps[0]!], null, ['compare']).slice(0, 2),
      ...quickFor([ps[1]!], null, ['compare']).slice(0, 1),
    ],
  });
}

function providerAnswer(
  prov: NonNullable<Resolved['provider']>,
  aspects: Aspect[],
  advice: boolean,
): CatalogReply {
  const ps = prov.products.slice(0, 8);
  const lines: string[] = advice ? [ADVICE_LEAD, ''] : [];
  if (aspects.length) {
    lines.push(`Here is what ${prov.name}'s products on Fincaploan publish:`);
    for (const p of ps)
      lines.push(
        `- ${label(p)}: ${aspects.map((a) => `${aspects.length > 1 ? `${a.label}: ` : ''}${short(a.value(p) ?? NP, 320)}`).join('; ')}`,
      );
  } else {
    const cats = [...new Set(prov.products.map((p) => p.category.name))];
    lines.push(
      `${prov.name} has ${prov.products.length} product${prov.products.length === 1 ? '' : 's'} listed on Fincaploan (${cats.join(', ')}):`,
    );
    for (const p of ps) lines.push(`- ${label(p)}: ${headline(p)}`);
  }
  const r = reply('provider', lines, ps, ps[0]!.category.vertical, {
    quickReplies: quickFor(ps.slice(0, 2), null, []),
  });
  if (prov.slug)
    r.actions.unshift({
      type: 'link',
      label: `${prov.name} profile`,
      url: `/lenders/${prov.slug}`,
    });
  if (prov.slug)
    r.citations.push({
      kind: 'LENDER',
      id: `lender:${prov.slug}`,
      url: `/lenders/${prov.slug}`,
      title: prov.name,
    });
  return r;
}

function categoriesSideBySide(
  cats: CatCategory[],
  snap: CatalogSnapshot,
  aspects: Aspect[],
  advice: boolean,
): CatalogReply {
  const lines: string[] = advice ? [ADVICE_LEAD, ''] : [];
  const shown: CatProduct[] = [];
  lines.push(
    `Here is how ${cats.map((c) => c.name.toLowerCase()).join(' and ')} products on Fincaploan compare, from their published details:`,
  );
  for (const c of cats) {
    const ps = snap.products
      .filter((p) => p.category.key === c.key)
      .sort(byDefault)
      .slice(0, 3);
    lines.push(
      `- **${c.name}** (${ps.length ? `${snap.products.filter((p) => p.category.key === c.key).length} products` : 'none published'})`,
    );
    for (const p of ps) {
      const facts = aspects.length
        ? aspects.map((a) => `${a.label}: ${short(a.value(p) ?? NP, 200)}`).join('; ')
        : headline(p);
      lines.push(`  - ${p.name} (${p.provider}): ${facts}`);
      shown.push(p);
    }
  }
  const vertical = (cats[0]!.vertical as Vertical) ?? null;
  return reply('compare_categories', lines, shown, vertical, {
    actions: cats.map((c) => ({
      type: 'link' as const,
      label: `See all ${c.name}`,
      url: catUrl(c),
    })),
    quickReplies: cats
      .map((c) =>
        c.vertical === 'INSURANCE'
          ? `Which ${c.name.toLowerCase()} has the highest claim settlement ratio?`
          : `Which ${c.name.toLowerCase()} has the lowest interest rate?`,
      )
      .slice(0, 2),
  });
}

function categoriesOverview(snap: CatalogSnapshot, vertical: Vertical): CatalogReply {
  const counts = new Map<string, number>();
  for (const p of snap.products)
    if (p.category.vertical === vertical)
      counts.set(p.category.key, (counts.get(p.category.key) ?? 0) + 1);
  const cats = snap.categories.filter((c) => counts.get(c.key));
  const lines = [
    `Fincaploan currently lists ${vertical === 'INSURANCE' ? 'insurance plans' : 'loans'} in these categories:`,
    ...cats.map(
      (c) => `- **${c.name}**: ${counts.get(c.key)} product${counts.get(c.key) === 1 ? '' : 's'}`,
    ),
    '',
    'Ask me about any of them, for example the lowest rate, documents, eligibility or a comparison.',
  ];
  return {
    tool: 'catalog',
    behaviour: 'tool_products',
    intent: 'categories',
    text: `${lines.join('\n')}\n\n${footer(vertical)}`,
    citations: cats
      .slice(0, 6)
      .map((c) => ({ kind: 'PRODUCT', id: `category:${c.key}`, url: catUrl(c), title: c.name })),
    actions: [
      {
        type: 'link',
        label: vertical === 'INSURANCE' ? 'Browse insurance' : 'Browse loans',
        url: vertical === 'INSURANCE' ? '/insurance' : '/loans',
      },
    ],
    quickReplies: cats.slice(0, 3).map((c) => `Show ${c.name.toLowerCase()} options`),
  };
}

function listCategory(
  scope: CatProduct[],
  catName: string,
  cat: CatCategory | null,
  compare: boolean,
): CatalogReply {
  const vertical = scope[0]!.category.vertical;
  const ps = [...scope].sort(byDefault).slice(0, 8);
  const lines = [
    `Here ${scope.length === 1 ? 'is the' : `are the ${scope.length}`} ${catName.toLowerCase()} ${scope.length === 1 ? 'product' : 'products'} published on Fincaploan${scope.length > ps.length ? ` (showing ${ps.length})` : ''}:`,
    ...ps.map((p) => `- ${label(p)}: ${headline(p)}`),
    '',
    `${vertical === 'LOAN' ? 'Sorted by starting interest rate' : 'Listed'} for easy reading; this is not a ranking or a recommendation, and sponsored placements do not change it.`,
  ];
  const r = reply(compare ? 'compare_category' : 'list', lines, ps, vertical, {
    behaviour: 'tool_products',
    quickReplies: quickFor(ps, cat, []),
  });
  return r;
}

const byDefault = (a: CatProduct, z: CatProduct): number => {
  const ra = a.loan?.minRateBps ?? a.insurance?.premiumFromMinor ?? Number.MAX_SAFE_INTEGER;
  const rz = z.loan?.minRateBps ?? z.insurance?.premiumFromMinor ?? Number.MAX_SAFE_INTEGER;
  return ra - rz || a.name.localeCompare(z.name);
};

function ranked(
  t: string,
  scope: CatProduct[],
  catName: string,
  cat: CatCategory | null,
  aspects: Aspect[],
): CatalogReply | null {
  const vertical = scope[0]!.category.vertical;
  if (aspects.length && !aspects.some((x) => x.metric))
    return categoryFacts(scope, catName, cat, aspects);
  let a = aspects.find((x) => x.metric);
  if (!a)
    a = ASPECTS.find(
      (x) => x.key === (vertical === 'LOAN' ? 'rate' : /claim|settle/.test(t) ? 'csr' : 'premium'),
    )!;
  const low = LOW.test(t);
  const high = HIGH.test(t.replace(/\bbest\b/g, ''));
  const dir: 'low' | 'high' = low && !high ? 'low' : high && !low ? 'high' : (a.better ?? 'low');
  const withV = scope.filter((p) => a!.metric!(p) !== null);
  const without = scope.filter((p) => a!.metric!(p) === null);
  if (!withV.length) return categoryFacts(scope, catName, cat, [a]);
  withV.sort(
    (x, y) =>
      (dir === 'low' ? a!.metric!(x)! - a!.metric!(y)! : a!.metric!(y)! - a!.metric!(x)!) ||
      x.name.localeCompare(y.name),
  );
  const top = withV[0]!;
  const word = dir === 'low' ? 'lowest' : 'highest';
  const what = a.key === 'rate' ? 'starting interest rate' : a.label.toLowerCase();
  const lines = [
    `Among the ${scope.length} ${catName.toLowerCase()} products on Fincaploan, ${label(top)} publishes the ${word} ${what}: ${a.value(top)}.`,
    '',
    `All of them, sorted by ${what} (${word} first):`,
    ...withV.slice(0, 8).map((p, i) => `${i + 1}. ${label(p)}: ${a!.value(p)}`),
    ...(without.length
      ? [
          `Not published: ${without
            .slice(0, 5)
            .map((p) => p.name)
            .join(', ')}.`,
        ]
      : []),
    '',
    a.key === 'rate'
      ? 'The rate you are offered depends on your profile (credit score, income, employer) and the lender decides it; the lowest starting rate is not necessarily the cheapest loan once fees and tenure are counted. This list is sorted by one published figure and is not a recommendation.'
      : 'This list is sorted by one published figure and is not a recommendation; check the other terms on each product page.',
  ];
  return reply('rank', lines, withV.slice(0, 6), vertical, {
    quickReplies: [
      ...(withV.length >= 2 ? [`Compare ${withV[0]!.name} and ${withV[1]!.name}`] : []),
      ...quickFor([top], null, [a.key]).slice(0, 2),
    ],
  });
}

function categoryFacts(
  scope: CatProduct[],
  catName: string,
  cat: CatCategory | null,
  aspects: Aspect[],
): CatalogReply | null {
  const vertical = scope[0]!.category.vertical;
  const ps = [...scope].sort(byDefault).slice(0, 6);
  const published = ps.filter((p) => aspects.some((a) => a.value(p) !== null));
  // nothing structured to say (e.g. "how long does disbursal take" with no TAT data): let retrieval answer
  if (!published.length) return null;
  const lines: string[] = [];
  const names = aspects.map((a) => a.label.toLowerCase()).join(' and ');
  if (aspects.length === 1 && aspects[0]!.key === 'documents') {
    // documents most products ask for, then the per-product lists
    const count = new Map<string, number>();
    for (const p of scope)
      for (const d of new Set(p.documents.map((x) => sentence(x))))
        count.set(d, (count.get(d) ?? 0) + 1);
    const common = [...count.entries()]
      .filter(([, c]) => c >= 2)
      .sort((a, z) => z[1] - a[1])
      .slice(0, 6);
    lines.push(`Documents asked for by ${catName.toLowerCase()} products on Fincaploan:`);
    if (common.length) {
      lines.push('Most often requested:');
      for (const [d, c] of common) lines.push(`- ${d} (${c} of ${scope.length} products)`);
      lines.push('', 'Other documents, by product:');
    }
    for (const p of ps) {
      const own = p.documents.map(sentence).filter((d) => !common.some(([c]) => c === d));
      lines.push(
        `- ${label(p)}: ${!p.documents.length ? NP : common.length ? (own.length ? `also ${own.join('; ')}` : 'the common documents above') : own.join('; ')}`,
      );
    }
    lines.push('', 'The lender may ask for more documents during verification.');
  } else {
    lines.push(
      `Here is the published ${names} for ${catName.toLowerCase()} products on Fincaploan:`,
    );
    for (const p of ps) {
      const vals = aspects.map(
        (a) => `${aspects.length > 1 ? `${a.label}: ` : ''}${short(a.value(p) ?? NP, 320)}`,
      );
      lines.push(`- ${label(p)}: ${vals.join('; ')}`);
    }
    if (scope.length > ps.length)
      lines.push(`(${scope.length - ps.length} more on the category page.)`);
    if (aspects.some((a) => a.key === 'eligibility'))
      lines.push(
        '',
        'Eligibility shown here is indicative; the lender or insurer makes the final decision. The eligibility check compares your answers with these criteria without affecting your credit score.',
      );
  }
  return reply('category_fact', lines, ps, vertical, {
    quickReplies: quickFor(
      ps,
      cat,
      aspects.map((a) => a.key),
    ),
    ...(aspects.some((a) => a.key === 'eligibility') && vertical === 'LOAN'
      ? { actions: [{ type: 'link', label: 'Check eligibility', url: '/check-eligibility' }] }
      : {}),
  });
}

const ADVICE_LEAD =
  'I can’t tell you which one to choose, because that would be personal advice. Here is what the published details show, so you can compare for yourself:';

/** Feature filters for "plans for senior citizens", "loans for self-employed" and similar. */
const NEEDS: { rx: RegExp; note: string; score: (p: CatProduct) => number | null }[] = [
  {
    rx: /senior|elderly|old(?:er)? (?:age|people|person|parents)|parents|retired|pensioner|60\+|above 60|over 60/,
    note: 'highest maximum entry age first',
    score: (p) => p.insurance?.maxEntryAge ?? p.loan?.maxAge ?? null,
  },
  {
    rx: /self[- ]?employed|business ?(?:owner|men|man|people)|freelanc|professionals?|shop ?keepers?|traders?/,
    note: 'products that accept self-employed applicants',
    score: (p) =>
      p.loan?.employmentTypes.some((e) => /self|business|professional/i.test(e))
        ? 1
        : p.loan
          ? 0
          : null,
  },
  {
    rx: /salaried|employees?|job holders?/,
    note: 'products that accept salaried applicants',
    score: (p) => (p.loan?.employmentTypes.some((e) => /salar/i.test(e)) ? 1 : p.loan ? 0 : null),
  },
  {
    rx: /low (?:credit|cibil)|bad (?:credit|cibil)|poor (?:credit|cibil)|low score|no credit history|new to credit|first[- ]time borrowers?/,
    note: 'lowest published minimum credit score first',
    score: (p) => (p.loan?.minCreditScore != null ? -p.loan.minCreditScore : null),
  },
  {
    rx: /low (?:income|salary)|small (?:income|salary)/,
    note: 'lowest minimum income first',
    score: (p) => (p.loan?.minMonthlyIncomeMinor != null ? -p.loan.minMonthlyIncomeMinor : null),
  },
  {
    rx: /quick|fast|urgent|instant|emergency|same day/,
    note: 'fastest published disbursal first',
    score: (p) => (p.loan ? (p.loan.instant ? 1000 : 0) - (p.loan.disbursalHours ?? 500) : null),
  },
  {
    rx: /large (?:amount|loan)|big (?:amount|loan)|high amount|large cover|high cover/,
    note: 'largest maximum amount first',
    score: (p) => p.loan?.maxAmountMinor ?? p.insurance?.maxCoverMinor ?? null,
  },
  {
    rx: /long(?:er)? tenure|low(?:er)? emi|small(?:er)? emi/,
    note: 'longest maximum tenure first',
    score: (p) => p.loan?.maxTenureMonths ?? null,
  },
];

function adviceNeutral(
  text: string,
  scope: CatProduct[],
  catName: string,
  cat: CatCategory | null,
  aspects: Aspect[],
): CatalogReply {
  const vertical = scope[0]!.category.vertical;
  const t = text.toLowerCase();
  const forX = FOR_X.exec(t)?.[1]?.replace(/^(?:a|an|the|my|me|us|our)\s+/, '') ?? null;
  const need = NEEDS.find((nd) => nd.rx.test(t));
  let ps = [...scope];
  let how =
    vertical === 'LOAN' ? 'sorted by starting interest rate' : 'listed with their key terms';
  if (need) {
    const scored = ps.map((p) => ({ p, v: need.score(p) }));
    ps = scored
      .filter((x) => x.v !== null)
      .sort((a, z) => z.v! - a.v! || byDefault(a.p, z.p))
      .map((x) => x.p)
      .filter((p) => !/accept/.test(need.note) || need.score(p) === 1);
    if (!ps.length) ps = [...scope].sort(byDefault);
    how = need.note;
  } else if (forX && !/\bme\b|\bus\b|\bmy ?self\b/.test(forX)) {
    // free-text need ("for a wedding", "for family", "for international travel"): products whose published text mentions it
    const want = distinctive(forX, new Set(['the', 'and', 'for', 'with', 'my', 'our']));
    const hits = scope
      .map((p) => {
        const hay = wordSet(
          [p.name, p.summary, p.description, ...p.benefits, ...p.riders.map((r) => r.label)]
            .filter(Boolean)
            .join(' '),
        );
        return { p, n: want.filter((w) => hay.has(w) || hay.has(sing(w))).length };
      })
      .filter((x) => x.n > 0)
      .sort((a, z) => z.n - a.n || byDefault(a.p, z.p));
    if (hits.length) {
      ps = hits.map((x) => x.p);
      how = `products whose published description mentions “${forX}”`;
    } else ps.sort(byDefault);
  } else ps.sort(byDefault);
  ps = ps.slice(0, 6);
  const extra = aspects.filter((a) => a.metric || a.key === 'eligibility');
  const lines = [
    ADVICE_LEAD,
    '',
    `${catName}${forX && !need && !/\bme\b/.test(forX) ? ` for ${forX}` : ''} on Fincaploan (${how}):`,
    ...ps.map((p) => {
      const facts = extra.length
        ? extra.map((a) => `${a.label}: ${short(a.value(p) ?? NP, 320)}`).join('; ')
        : headline(p);
      const why =
        need?.rx.source.includes('senior') && p.insurance
          ? ` (entry age ${range(p.insurance.minEntryAge, p.insurance.maxEntryAge, String) ?? NP})`
          : '';
      return `- ${label(p)}: ${facts}${why}`;
    }),
    '',
    'Look at the full terms (fees, exclusions, waiting periods) on each product page before deciding. Listing order is not a ranking and sponsored placements do not change it.',
  ];
  return reply('advice_neutral', lines, ps, vertical, {
    quickReplies: [
      ...(ps.length >= 2 ? [`Compare ${ps[0]!.name} and ${ps[1]!.name}`] : []),
      ...quickFor(ps.slice(0, 1), cat, ['compare']).slice(0, 2),
    ],
    actions: [
      ...(ps.length >= 2
        ? [
            {
              type: 'link' as const,
              label: 'Compare these',
              url: `/compare?slugs=${ps
                .slice(0, 4)
                .map((p) => p.slug)
                .join(',')}`,
            },
          ]
        : []),
      ...(vertical === 'LOAN'
        ? [{ type: 'link' as const, label: 'Check eligibility', url: '/check-eligibility' }]
        : []),
    ],
  });
}
