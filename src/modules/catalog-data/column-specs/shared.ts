import { ColumnSpec, Group } from './types';

const productField = (
  key: string,
  label: string,
  group: Group,
  type: ColumnSpec['type'],
  example: string,
  readBy: ColumnSpec['readBy'],
  extra: Partial<ColumnSpec> = {},
): ColumnSpec => ({
  key: `product.${key}`,
  label,
  group,
  sheet:
    type === 'text' || type === 'textarea' || type === 'faqs' || type === 'list'
      ? 'copy'
      : 'structured',
  type,
  publicRead: readBy.length > 0,
  example,
  target: { model: 'Product', field: key },
  regulated: false,
  readBy,
  ...extra,
});

/**
 * A copy column stored as a ProductAttribute row (key `copy:<name>`). No public page renders these yet, so they
 * are NOT scored (publicRead false) until Phase 9 gives each one a page slot; storing them now lets editors write
 * the verdict once and have it ready, rather than losing it.
 */
const verdictAttr = (name: string, label: string, example: string): ColumnSpec => ({
  key: `attribute.copy:${name}`,
  label,
  group: 'Verdict & USPs',
  sheet: 'copy',
  type: 'textarea',
  publicRead: false,
  example,
  target: { model: 'ProductAttribute', field: 'valueText', attributeKey: `copy:${name}` },
  regulated: false,
  readBy: [],
  note: 'No public page renders this yet; excluded from the score until one does.',
});

/** Product-level columns that every loan and insurance product has. Readers come from the scan, see read-map.ts. */
export const PRODUCT_COLUMNS = (reads: Record<string, ColumnSpec['readBy']>): ColumnSpec[] => {
  const r = (k: string) => reads[k] ?? [];
  return [
    productField(
      'name',
      'Product name',
      'Identity',
      'text',
      'Name exactly as the provider brands it',
      r('name'),
    ),
    productField('slug', 'URL slug', 'Identity', 'text', 'lowercase-with-dashes', r('slug')),
    productField(
      'summary',
      'One-line summary',
      'Identity',
      'textarea',
      'One plain sentence about who it suits',
      r('summary'),
    ),
    productField(
      'dataSource',
      'Data source note',
      'Identity',
      'text',
      'Provider rate card, April 2026',
      r('dataSource'),
    ),
    productField(
      'lastVerifiedAt',
      'Last verified on',
      'Identity',
      'date',
      '2026-04-01',
      r('lastVerifiedAt'),
    ),
    productField(
      'benefits',
      'Key benefits (one per line)',
      'What the product gives',
      'list',
      'first benefit\nsecond benefit',
      r('benefits'),
    ),
    productField(
      'documentsRequired',
      'Documents required (one per line)',
      'Eligibility & documents',
      'list',
      'PAN card\nAddress proof',
      r('documentsRequired'),
    ),
    verdictAttr(
      'verdict',
      'Our verdict',
      'Two or three sentences on who should and should not choose this.',
    ),
    verdictAttr(
      'bestFor',
      'Best for',
      'Salaried borrowers with a bureau score above the lender cutoff.',
    ),
    verdictAttr('watchOut', 'Watch out for', 'The fee or condition most people miss.'),
    productField(
      'faqs',
      'FAQs',
      'Questions',
      'faqs',
      'question | answer (one pair per line)',
      r('faqs'),
    ),
    productField(
      'metaTitle',
      'SEO title',
      'Page & SEO',
      'text',
      'Under 60 characters',
      r('metaTitle'),
    ),
    productField(
      'metaDescription',
      'SEO description',
      'Page & SEO',
      'textarea',
      'Under 160 characters',
      r('metaDescription'),
    ),
    productField(
      'partnerApplyUrl',
      'Apply / quote hand-off URL',
      'Page & SEO',
      'url',
      'https://provider.example/apply',
      r('partnerApplyUrl'),
    ),
    productField(
      'description',
      'Page body',
      'Page body',
      'textarea',
      'The long description shown on the product page',
      r('description'),
    ),
    productField(
      'disclaimers',
      'Disclaimers (one per line)',
      'Page body',
      'list',
      'Rates are indicative.',
      r('disclaimers'),
    ),
  ];
};
