export type Vertical = 'LOAN' | 'INSURANCE' | 'OTHER';

export interface LoanDetails {
  loanType: string;
  minAmountMinor: string | null;
  maxAmountMinor: string | null;
  minRateBps: number | null;
  maxRateBps: number | null;
  aprBps: number | null;
  minTenureMonths: number | null;
  maxTenureMonths: number | null;
  processingFeeBpsMin: number | null;
  processingFeeBpsMax: number | null;
  otherCharges: string | null;
  minAge: number | null;
  maxAge: number | null;
  employmentTypes: string[];
  minMonthlyIncomeMinor: string | null;
  supportedCities: string[];
  repaymentFrequency: string | null;
  prepaymentTerms: string | null;
  foreclosureTerms: string | null;
  eligibilityNotes: string | null;
  extra: Record<string, unknown>;
  // wave 1 typed columns: null = the provider has not supplied it
  rateType?: 'FIXED' | 'FLOATING' | 'REDUCING' | 'FLAT' | null;
  benchmark?: string | null;
  spreadBps?: number | null;
  aprMinBps?: number | null;
  aprMaxBps?: number | null;
  minAgeAtMaturity?: number | null;
  maxAgeAtMaturity?: number | null;
  minWorkExperienceMonths?: number | null;
  minBusinessVintageMonths?: number | null;
  minTurnoverMinor?: string | null;
  minCreditScore?: number | null;
  minScoreBand?: string | null;
  employerCategories?: string[];
  instant?: boolean | null;
  preApprovedAvailable?: boolean | null;
  digitalProcess?: boolean | null;
  expectedTatHours?: number | null;
  disbursalHours?: number | null;
  maxLtvBps?: number | null;
  prepaymentPolicy?: 'FREE' | 'CHARGEABLE' | 'LOCK_IN' | 'NOT_ALLOWED' | null;
  foreclosureChargeBps?: number | null;
  partPaymentRules?: string | null;
  moratoriumMonths?: number | null;
  topUpAvailable?: boolean | null;
  balanceTransferEligible?: boolean | null;
  segmentFlags?: string[];
  kfsUrl?: string | null;
  sampleAgreementUrl?: string | null;
  categoryDetails?: Record<string, unknown>;
}
export interface InsuranceDetails {
  policyType: string;
  minCoverMinor: string | null;
  maxCoverMinor: string | null;
  minEntryAge: number | null;
  maxEntryAge: number | null;
  minTermYears: number | null;
  maxTermYears: number | null;
  premiumFrequencies: string[];
  premiumNote: string | null;
  waitingPeriodDays: number | null;
  copayPercent: number | null;
  deductibleMinor: string | null;
  roomRentLimit: string | null;
  exclusions: string[];
  addOns: unknown[];
  claimProcess: string | null;
  renewalTerms: string | null;
  extra: Record<string, unknown>;
  uin?: string | null;
  claimSettlementRatioBps?: number | null;
  csrYear?: number | null;
  csrSource?: string | null;
  incurredClaimRatioBps?: number | null;
  solvencyRatioBps?: number | null;
  networkHospitalCount?: number | null;
  networkGarageCount?: number | null;
  roomRentLimitText?: string | null;
  ncbBps?: number | null;
  noClaimBonusBps?: number | null;
  restorationBenefit?: boolean | null;
  preHospDays?: number | null;
  postHospDays?: number | null;
  dayCareCount?: number | null;
  ayushCovered?: boolean | null;
  opdCovered?: boolean | null;
  maternityCovered?: boolean | null;
  lifelongRenewal?: boolean | null;
  freeLookDays?: number | null;
  minPolicyTermYears?: number | null;
  premiumPaymentTerms?: number[];
  payoutOptions?: string[];
  smokerDifferentiated?: boolean | null;
  tripType?: string | null;
  geography?: string[];
  idvMinMinor?: string | null;
  idvMaxMinor?: string | null;
  zeroDepAvailable?: boolean | null;
  premiumFromMinor?: string | null;
  premiumSource?: string | null;
  premiumAsOf?: string | null;
  brochureUrl?: string | null;
  policyWordingUrl?: string | null;
  categoryDetails?: Record<string, unknown>;
}
export interface PublicFee {
  kind: string;
  label: string;
  flatMinor: string | null;
  percentBps: number | null;
  minMinor: string | null;
  maxMinor: string | null;
  gstApplicable: boolean;
  appliesWhen: string | null;
  platformFee: boolean;
}
export interface PublicSlab {
  version: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  minScore: number | null;
  maxScore: number | null;
  minIncomeMinor: string | null;
  employerCategory: string | null;
  minLtvBps: number | null;
  maxLtvBps: number | null;
  minAmountMinor: string | null;
  maxAmountMinor: string | null;
  minTenureMonths: number | null;
  maxTenureMonths: number | null;
  rateBps: number;
  feeBps: number | null;
}
export interface CostScenario {
  label: string;
  annualRateBps: number;
  emiMinor: string;
  totalInterestMinor: string;
  upfrontFeesMinor: string;
  gstOnFeesMinor: string;
  totalPayableMinor: string;
  effectiveAprBps: number | null;
}
export interface CostIllustration {
  label: string;
  indicative: true;
  sampleAmountMinor: string;
  sampleTenureMonths: number;
  gstAssumptionBps: number;
  method: string;
  feesSupplied: boolean;
  scenarios: CostScenario[];
  feeLines: {
    kind: string;
    label: string;
    amountMinor: string;
    gstMinor: string;
    platformFee: boolean;
  }[];
  notIncluded: { unquantifiedFees: string[]; contingentCharges: string[] };
}
export interface PublicRider {
  key: string;
  label: string;
  description: string | null;
  optional: boolean;
  premiumNote: string | null;
}
export interface PublicInsurerStat {
  year: number;
  csrIndividualBps: number | null;
  csrGroupBps: number | null;
  icrBps: number | null;
  solvencyRatioBps: number | null;
  source: string;
  sourceUrl: string | null;
  verifiedAt: string | null;
}
export interface Provider {
  id: string;
  name: string;
  kind?: string | null;
  logoUrl?: string | null;
  rbiLicenceNo?: string | null;
  irdaiRegNo?: string | null;
  description?: string | null;
  websiteUrl?: string | null;
  cities?: string[];
  grievanceOfficer?: { name: string | null; email: string | null; phone: string | null } | null;
  customerCare?: { phone: string | null; email: string | null; url: string | null } | null;
  rating?: {
    value: number;
    count: number | null;
    source: string | null;
    asOf: string | null;
  } | null;
}
export interface Freshness {
  lastVerifiedAt: string | null;
  ageDays: number | null;
  stale: boolean;
  staleAfterDays: number;
}
export interface ProductAttribute {
  key: string;
  value: number | string | boolean | null;
  unit: string | null;
  source: string | null;
  verifiedAt: string | null;
}
export interface PublicProduct {
  slug: string;
  name: string;
  summary: string | null;
  description: string | null;
  benefits: string[];
  category: { key: string; name: string; vertical: Vertical };
  provider: Provider;
  freshness?: Freshness;
  /** Provider hand-off: present on the detail response only. */
  apply?: { available: boolean; buttonLabel?: string };
  /** false when the provider cannot receive enquiries (listed from its published information, no partnership) */
  enquiry?: { available: boolean };
  faqs: { q: string; a: string }[];
  disclaimers: string[];
  documentsRequired: string[];
  seo: { title: string | null; description: string | null };
  dataSource: string | null;
  lastVerifiedAt: string | null;
  publishedAt: string | null;
  loan?: LoanDetails;
  insurance?: InsuranceDetails;
  fees?: PublicFee[];
  rateSlabs?: PublicSlab[];
  costIllustration?: CostIllustration | null;
  riders?: PublicRider[];
  insurerStats?: PublicInsurerStat[];
  attributes: ProductAttribute[];
  notice: string;
}

export type SortKey = 'name' | 'rate_asc' | 'updated';
export interface ProductQuery {
  category?: string;
  vertical?: Vertical;
  partner?: string;
  city?: string;
  amountMinor?: number;
  q?: string;
  sort?: SortKey;
  page?: number;
  pageSize?: number;
}

export type CompareFormat =
  | 'money'
  | 'bps'
  | 'months'
  | 'text'
  | 'number'
  | 'list'
  | 'percent'
  | 'days'
  | 'hours'
  | 'years'
  | 'boolean';
export type CellValue = string | number | boolean | string[] | null;
export interface CompareCell {
  slug: string;
  available: boolean;
  value: CellValue;
  source: string | null;
  verifiedAt: string | null;
}
export interface CompareRow {
  key: string;
  label: string;
  group?: string | null;
  format: CompareFormat;
  cells: CompareCell[];
}
export interface Comparison {
  category: string;
  vertical?: Vertical;
  products: {
    slug: string;
    name: string;
    provider: string;
    providerLogoUrl?: string | null;
    freshness?: Freshness;
  }[];
  rows: CompareRow[];
  ranking: string;
  notice: string;
}

export interface ContentPage {
  slug: string;
  type: 'PAGE' | 'ARTICLE' | 'LANDING' | 'GLOSSARY' | 'COMPARISON' | 'CATEGORY';
  locale?: string;
  availableLocales?: string[];
  title: string;
  excerpt: string | null;
  html: string;
  author: { name: string; slug: string; bio: string | null; credentials: string | null } | null;
  publishedAt: string | null;
  updatedAt: string;
  sources: string[];
  breadcrumbs: { name: string; path: string }[];
  related: { slug: string; title: string }[];
  seo: {
    title: string;
    description: string | null;
    canonical: string;
    robots: string;
    og: { title: string; description: string | null; imageMediaId: string | null };
  };
  structuredData: Record<string, unknown>[];
}
export interface Faq {
  question: string;
  answer: string;
  category: string | null;
}

/** GET /categories: `data[]` + `meta.insuranceEnabled`. */
export interface CategoryField {
  key: string;
  label: string;
  type:
    | 'text'
    | 'textarea'
    | 'int'
    | 'money'
    | 'percent'
    | 'bool'
    | 'enum'
    | 'list'
    | 'intlist'
    | 'url'
    | 'date';
  unit: string | null;
  target: 'loan' | 'insurance' | 'categoryDetails';
  options: { value: string; label: string }[] | null;
}
export interface ApiCategory {
  key: string;
  name: string;
  vertical: Vertical;
  sortOrder: number;
  productCount: number;
  /** Display labels for the typed fields of this category (same metadata the admin form uses). */
  fields?: CategoryField[];
  attributes: { key: string; label: string; unit: string | null; comparable: boolean }[];
}
export interface CategoriesResult {
  categories: ApiCategory[];
  insuranceEnabled: boolean;
}
/** GET /content (public listing): no body. */
export interface ContentSummary {
  slug: string;
  title: string;
  excerpt: string | null;
  type: ContentPage['type'];
  publishedAt: string | null;
  author: { name: string } | null;
}
export interface ContentListQuery {
  type?: ContentPage['type'];
  q?: string;
  page?: number;
  pageSize?: number;
}
