/**
 * Every interactive public feature, in one place. For each: where it lives, how it is switched off, which pages make it an
 * SEO entity, which analytics event records its use, and where its copy is managed. The admin inventory computes the
 * live status of each of these from the database; nothing here is a claim that the work is done.
 *
 * The frontend keeps its own path table (web/src/features/public/features.ts) because it must map a URL to a key without a
 * round trip. Both lists are pinned by tests to the same keys.
 */
export interface PublicFeature {
  key: string;
  label: string;
  /** Postgres regex over seo_pages.url: the pages that make this feature a crawled, tracked SEO entity. */
  seoPattern: string;
  /** Analytics event (product-analytics taxonomy) emitted when the feature is used; null when none exists. */
  event: string | null;
  /** Where staff manage the feature's copy and content. */
  copy: { where: string; to: string } | null;
}

export const PUBLIC_FEATURES: PublicFeature[] = [
  {
    key: 'calculators',
    label: 'Calculators',
    seoPattern: '^/calculators',
    event: 'calculator_use',
    copy: { where: 'Pages & articles (copy), Settings (limits)', to: '/admin/content' },
  },
  {
    key: 'eligibility',
    label: 'Eligibility checker',
    seoPattern: '^/check-eligibility',
    event: 'eligibility_start',
    copy: { where: 'Eligibility rules, Consent texts', to: '/admin/eligibility' },
  },
  {
    key: 'enquiry',
    label: 'Enquiry form',
    seoPattern: '^/enquire',
    event: 'support_contact',
    copy: { where: 'Consent texts', to: '/admin/consent' },
  },
  {
    key: 'compare',
    label: 'Compare products',
    seoPattern: '^/compare',
    event: 'compare_add',
    copy: null,
  },
  { key: 'search', label: 'Product search', seoPattern: '^/search', event: 'search', copy: null },
  {
    key: 'credit_score',
    label: 'Credit score check',
    seoPattern: '^/credit-score',
    event: null,
    copy: { where: 'Consent texts', to: '/admin/consent' },
  },
  {
    key: 'insurance_quote',
    label: 'Insurance quotes',
    seoPattern: '^/insurance/quote',
    event: null,
    copy: { where: 'Integrations, Consent texts', to: '/admin/integrations' },
  },
  {
    key: 'glossary',
    label: 'Glossary',
    seoPattern: '^/glossary',
    event: null,
    copy: { where: 'Glossary', to: '/admin/glossary' },
  },
  {
    key: 'rates',
    label: 'Rate tracker',
    seoPattern: '^/rates',
    event: null,
    copy: { where: 'Rate tracker', to: '/admin/rate-tracker' },
  },
  {
    key: 'lender_pages',
    label: 'Lender and insurer pages',
    seoPattern: '^/lenders',
    event: null,
    copy: { where: 'Lender pages', to: '/admin/lender-pages' },
  },
  {
    key: 'city_pages',
    label: 'City landing pages',
    seoPattern: '^/loans/[^/]+/in/',
    event: 'category_view',
    copy: { where: 'Categories, Products', to: '/admin/categories' },
  },
  {
    key: 'complaints',
    label: 'Complaints',
    seoPattern: '^/complaints',
    event: 'complaint',
    copy: { where: 'Complaints, Consent texts', to: '/admin/complaints' },
  },
];
export const FEATURE_KEYS = PUBLIC_FEATURES.map((f) => f.key);
