import type { Faq, ProductBrief } from './api';

/**
 * Structured data builders. Only facts we hold are emitted: no ratings, no reviews, no offers/prices
 * (rates are ranges that depend on the applicant, so they are never declared as an offer).
 */
const origin = () => (typeof window === 'undefined' ? '' : window.location.origin);
const abs = (p: string) => (p.startsWith('http') ? p : `${origin()}${p}`);

export const breadcrumbLd = (items: { name: string; path: string }[]) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: abs(c.path) })),
});

/** FAQPage is only emitted when there is at least one visible question/answer pair on the page. */
export const faqLd = (faqs: Faq[]) => faqs.length === 0 ? null : ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
});

export const organizationLd = (o: { name: string; legalName?: string | null; websiteUrl?: string | null; path: string; phone?: string | null; email?: string | null }) => ({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: o.name,
  ...(o.legalName && o.legalName !== o.name ? { legalName: o.legalName } : {}),
  url: o.websiteUrl ?? abs(o.path),
  ...(o.phone || o.email ? { contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', ...(o.phone ? { telephone: o.phone } : {}), ...(o.email ? { email: o.email } : {}) } } : {}),
});

export const financialProductLd = (p: ProductBrief) => p.summary ? ({
  '@context': 'https://schema.org',
  '@type': 'FinancialProduct',
  name: p.name,
  description: p.summary,
  url: abs(`/products/${p.slug}`),
  provider: { '@type': 'Organization', name: p.lender.name },
  category: p.category.name,
}) : null;

export const definedTermLd = (t: { term: string; definition: string; path: string }) => ({
  '@context': 'https://schema.org',
  '@type': 'DefinedTerm',
  name: t.term,
  description: t.definition,
  url: abs(t.path),
  inDefinedTermSet: abs('/glossary'),
});

export const compact = <T,>(xs: (T | null | undefined)[]): T[] => xs.filter((x): x is T => x !== null && x !== undefined);
