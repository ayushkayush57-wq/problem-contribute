import type { EventName } from '@/lib/analytics';

/**
 * Public interactive features, keyed to URL paths. Admin can switch a feature off (setting `features.disabled`) and the
 * layout then shows a notice instead of the page; the same table decides which analytics event a visit records.
 * The backend registry (src/modules/public-features/registry.ts) holds the inventory metadata; a test pins both lists to
 * the same keys.
 */
export interface FeatureDef {
  key: string;
  label: string;
  test: (path: string) => boolean;
  event?: EventName;
}

const starts = (p: string) => (path: string) => path === p || path.startsWith(`${p}/`);

export const FEATURES: FeatureDef[] = [
  {
    key: 'calculators',
    label: 'Calculators',
    test: starts('/calculators'),
    event: 'calculator_use',
  },
  {
    key: 'eligibility',
    label: 'Eligibility checker',
    test: starts('/check-eligibility'),
    event: 'eligibility_start',
  },
  { key: 'enquiry', label: 'Enquiry form', test: starts('/enquire'), event: 'support_contact' },
  { key: 'compare', label: 'Compare products', test: starts('/compare'), event: 'compare_add' },
  { key: 'search', label: 'Product search', test: starts('/search'), event: 'search' },
  { key: 'credit_score', label: 'Credit score check', test: starts('/credit-score') },
  { key: 'insurance_quote', label: 'Insurance quotes', test: starts('/insurance/quote') },
  { key: 'glossary', label: 'Glossary', test: starts('/glossary') },
  { key: 'rates', label: 'Rate tracker', test: starts('/rates') },
  { key: 'lender_pages', label: 'Lender and insurer pages', test: starts('/lenders') },
  {
    key: 'city_pages',
    label: 'City landing pages',
    test: (p) => /^\/loans\/[^/]+\/in\/[^/]+$/.test(p),
    event: 'category_view',
  },
  { key: 'complaints', label: 'Complaints', test: starts('/complaints') },
];

export const featureFor = (path: string): FeatureDef | undefined =>
  FEATURES.find((f) => f.test(path));
