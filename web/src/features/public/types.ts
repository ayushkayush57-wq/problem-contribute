export type Vertical = 'LOAN' | 'INSURANCE' | 'OTHER';

export interface LoanDetails {
  loanType: string;
  minAmountMinor: string | null; maxAmountMinor: string | null;
  minRateBps: number | null; maxRateBps: number | null; aprBps: number | null;
  minTenureMonths: number | null; maxTenureMonths: number | null;
  processingFeeBpsMin: number | null; processingFeeBpsMax: number | null;
  otherCharges: string | null;
  minAge: number | null; maxAge: number | null;
  employmentTypes: string[];
  minMonthlyIncomeMinor: string | null;
  supportedCities: string[];
  repaymentFrequency: string | null;
  prepaymentTerms: string | null; foreclosureTerms: string | null; eligibilityNotes: string | null;
  extra: Record<string, unknown>;
}
export interface InsuranceDetails {
  policyType: string;
  minCoverMinor: string | null; maxCoverMinor: string | null;
  minEntryAge: number | null; maxEntryAge: number | null;
  minTermYears: number | null; maxTermYears: number | null;
  premiumFrequencies: string[]; premiumNote: string | null;
  waitingPeriodDays: number | null; copayPercent: number | null;
  deductibleMinor: string | null; roomRentLimit: string | null;
  exclusions: string[]; addOns: unknown[];
  claimProcess: string | null; renewalTerms: string | null;
  extra: Record<string, unknown>;
}
export interface ProductAttribute { key: string; value: number | string | boolean | null; unit: string | null; source: string | null; verifiedAt: string | null }
export interface PublicProduct {
  slug: string; name: string; summary: string | null; description: string | null;
  benefits: string[];
  category: { key: string; name: string; vertical: Vertical };
  provider: { id: string; name: string };
  faqs: { q: string; a: string }[];
  disclaimers: string[]; documentsRequired: string[];
  seo: { title: string | null; description: string | null };
  dataSource: string | null; lastVerifiedAt: string | null; publishedAt: string | null;
  loan?: LoanDetails; insurance?: InsuranceDetails;
  attributes: ProductAttribute[];
  notice: string;
}

export type SortKey = 'name' | 'rate_asc' | 'updated';
export interface ProductQuery {
  category?: string; vertical?: Vertical; partner?: string; city?: string;
  amountMinor?: number; q?: string; sort?: SortKey; page?: number; pageSize?: number;
}

export type CompareFormat = 'money' | 'bps' | 'months' | 'text' | 'number' | 'list' | 'percent' | 'days';
export type CellValue = string | number | boolean | string[] | null;
export interface CompareCell { slug: string; available: boolean; value: CellValue; source: string | null; verifiedAt: string | null }
export interface CompareRow { key: string; label: string; format: CompareFormat; cells: CompareCell[] }
export interface Comparison {
  category: string;
  products: { slug: string; name: string; provider: string }[];
  rows: CompareRow[];
  ranking: string; notice: string;
}

export interface ContentPage {
  slug: string; type: 'PAGE' | 'ARTICLE' | 'LANDING' | 'GLOSSARY' | 'COMPARISON' | 'CATEGORY';
  locale?: string; availableLocales?: string[];
  title: string; excerpt: string | null; html: string;
  author: { name: string; slug: string; bio: string | null; credentials: string | null } | null;
  publishedAt: string | null; updatedAt: string;
  sources: string[];
  breadcrumbs: { name: string; path: string }[];
  related: { slug: string; title: string }[];
  seo: { title: string; description: string | null; canonical: string; robots: string; og: { title: string; description: string | null; imageMediaId: string | null } };
  structuredData: Record<string, unknown>[];
}
export interface Faq { question: string; answer: string; category: string | null }

/** GET /categories: `data[]` + `meta.insuranceEnabled`. */
export interface ApiCategory {
  key: string; name: string; vertical: Vertical; sortOrder: number; productCount: number;
  attributes: { key: string; label: string; unit: string | null; comparable: boolean }[];
}
export interface CategoriesResult { categories: ApiCategory[]; insuranceEnabled: boolean }
/** GET /content (public listing): no body. */
export interface ContentSummary {
  slug: string; title: string; excerpt: string | null; type: ContentPage['type'];
  publishedAt: string | null; author: { name: string } | null;
}
export interface ContentListQuery { type?: ContentPage['type']; q?: string; page?: number; pageSize?: number }
