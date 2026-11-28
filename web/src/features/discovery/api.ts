import { del, get, http, post, type Envelope } from '@/lib/api/client';

export interface ProductBrief {
  slug: string; name: string; summary: string | null;
  category: { key: string; name: string; vertical: string };
  lender: { name: string };
  lastVerifiedAt: string | null; dataSource: string | null;
  loan?: {
    minRateBps: number | null; maxRateBps: number | null; aprBps: number | null;
    minAmountMinor: string | null; maxAmountMinor: string | null;
    minTenureMonths: number | null; maxTenureMonths: number | null;
    processingFeeBpsMin: number | null; processingFeeBpsMax: number | null;
    prepaymentTerms: string | null; foreclosureTerms: string | null;
  };
  insurance?: { policyType: string; claimSettlementRatioBps: number | null; csrYear: number | null; csrSource: string | null };
}
export interface Editorial { title: string; html: string; updatedAt: string; sources: string[] }
export interface Faq { q: string; a: string }

export interface LenderListItem { slug: string; name: string; kind: string | null; logoUrl?: string | null; description: string | null; productCount: number; categories: { key: string; name: string }[]; updatedOn: string | null }
export interface LenderRate { category: { key: string; name: string }; minRateBps: number | null; maxRateBps: number | null; productCount: number; updatedOn: string | null }
export interface LenderProfile {
  slug: string; name: string; legalName: string; kind: string | null; logoUrl?: string | null; description: string | null; websiteUrl: string | null;
  rbiLicenceNo: string | null; irdaiRegNo: string | null; cities: string[];
  customerCare: { phone: string | null; email: string | null; url: string | null };
  grievanceOfficer: { name: string | null; email: string | null; phone: string | null };
  products: ProductBrief[]; rates: LenderRate[];
  eligibility: { minAge: number | null; maxAge: number | null; minMonthlyIncomeMinor: string | null; minCreditScore: number | null; employmentTypes: string[]; note: string };
  faqs: Faq[]; editorial: Editorial | null; updatedOn: string | null; notice: string;
}
export interface CityPageData {
  category: { key: string; name: string }; city: string; citySlug: string; indexable: boolean; explicitCount: number;
  rateRange: { minRateBps: number | null; maxRateBps: number | null }; updatedOn: string | null;
  products: ProductBrief[]; nationalProducts: ProductBrief[]; lenders: string[]; faqs: Faq[]; editorial: Editorial | null; notice: string;
}
export interface CityListItem { category: { key: string; name: string }; city: string; slug: string; productCount: number; indexable: boolean }
export interface CompareSide {
  slug: string; name: string; productCount: number; minRateBps: number | null; maxRateBps: number | null;
  minAmountMinor: string | null; maxAmountMinor: string | null; minTenureMonths: number | null; maxTenureMonths: number | null;
  processingFeeBpsMin: number | null; processingFeeBpsMax: number | null; prepaymentTerms: string | null; foreclosureTerms: string | null;
  updatedOn: string | null; products: ProductBrief[];
}
export interface LenderComparison { category: { key: string; name: string }; commonCategories: string[]; a: CompareSide; b: CompareSide; editorial: Editorial | null; indexable: boolean; notice: string }

export interface GlossaryItem { slug: string; term: string; definition: string; locale: string; updatedAt: string }
export interface GlossaryTerm extends GlossaryItem { fallback: boolean; availableLocales: string[]; related: { slug: string; term: string }[] }

export interface RateRow { lender: { name: string; slug: string | null }; minRateBps: number | null; maxRateBps: number | null; productCount: number; updatedOn: string | null; dataSources: string[] }
export interface SeriesPoint { date: string; minBps: number | null; maxBps: number | null }
export interface CategoryRates { category: { key: string; name: string }; updatedOn: string | null; lenders: RateRow[]; history: SeriesPoint[]; notice: string }
export interface RateHistory { category: { key: string; name: string }; lender: string | null; days: number; series: SeriesPoint[]; note: string }

export interface PriceAlert { id: string; thresholdBps: number; channel: string; createdAt: string; lastNotifiedAt: string | null; product: { name: string; slug: string } | null; category: { key: string; name: string } | null }
export interface AlertNotification { id: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }

const enc = encodeURIComponent;
export const dk = {
  lenders: ['disc', 'lenders'] as const,
  lender: (slug: string) => ['disc', 'lender', slug] as const,
  city: (c: string, city: string) => ['disc', 'city', c, city] as const,
  cities: ['disc', 'cities'] as const,
  compare: (pair: string, cat: string) => ['disc', 'compare', pair, cat] as const,
  glossary: (locale: string, q: string) => ['disc', 'glossary', locale, q] as const,
  term: (slug: string, locale: string) => ['disc', 'term', slug, locale] as const,
  rates: (c: string) => ['disc', 'rates', c] as const,
  alerts: ['me', 'price-alerts'] as const,
};

export const getLenders = () => get<LenderListItem[]>('/lenders');
export const getLender = (slug: string) => get<LenderProfile>(`/lenders/${enc(slug)}`);
export const getCities = () => get<CityListItem[]>('/cities');
export const getCity = (category: string, city: string) => get<CityPageData>(`/cities/${enc(category)}/${enc(city)}`);
export const getLenderComparison = (pair: string, category?: string) => get<LenderComparison>(`/lender-comparisons/${enc(pair)}`, category ? { category } : undefined);
export const getGlossary = (locale: string, q?: string) => get<GlossaryItem[]>('/glossary', { locale, ...(q ? { q } : {}) });
export const getTerm = (slug: string, locale: string) => get<GlossaryTerm>(`/glossary/${enc(slug)}`, { locale });
export const getCategoryRates = (category: string) => get<CategoryRates>(`/rates/${enc(category)}`);
export const getRateHistory = (category: string, lender?: string, days = 180) => get<RateHistory>('/rates/history', { category, ...(lender ? { lender } : {}), days });
export const getMyAlerts = () => get<{ alerts: PriceAlert[]; notifications: AlertNotification[] }>('/me/price-alerts');
export const createAlert = (body: { productSlug?: string; categoryKey?: string; thresholdBps: number }) => post<PriceAlert>('/me/price-alerts', body);
export const deleteAlert = (id: string) => del(`/me/price-alerts/${enc(id)}`);
export const markAlertsRead = () => post('/me/price-alerts/notifications/read');

/** GET /content with `meta.facets` (the shared `page()` helper drops meta). */
export interface ContentFacets { types: { type: string; count: number }[]; authors: { slug: string; name: string; credentials: string | null }[]; categories: { slug: string; title: string; count: number }[] }
export interface LearnItem { slug: string; title: string; excerpt: string | null; type: string; publishedAt: string | null; category: string | null; author: { name: string; slug: string } | null }
export async function listLearn(params: { type?: string; category?: string; author?: string; q?: string; page: number; pageSize: number }) {
  const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  const r = (await http.get<Envelope<LearnItem[]> & { meta?: { total?: number; facets?: ContentFacets } }>('/content', { params: clean })).data;
  return { items: r.data, total: r.meta?.total ?? r.data.length, facets: r.meta?.facets ?? { types: [], authors: [], categories: [] } };
}
