import { describe, expect, it } from 'vitest';
import { withLang } from '@/features/public/components/Seo';
import { breadcrumbLd, definedTermLd, faqLd, financialProductLd, organizationLd } from './ld';
import type { ProductBrief } from './api';

describe('structured data', () => {
  it('breadcrumbs are ordered and absolute', () => {
    const ld = breadcrumbLd([{ name: 'Home', path: '/' }, { name: 'Lenders', path: '/lenders' }]);
    expect(ld.itemListElement.map((i) => i.position)).toEqual([1, 2]);
    expect(ld.itemListElement[1]!.item).toMatch(/\/lenders$/);
  });
  it('FAQPage only when there are questions', () => {
    expect(faqLd([])).toBeNull();
    expect(faqLd([{ q: 'Q?', a: 'A.' }])).toMatchObject({ '@type': 'FAQPage', mainEntity: [{ name: 'Q?', acceptedAnswer: { text: 'A.' } }] });
  });
  it('never emits ratings, reviews or offers', () => {
    const p = { slug: 's', name: 'Loan', summary: 'About', category: { key: 'k', name: 'K', vertical: 'LOAN' }, lender: { name: 'L' }, lastVerifiedAt: null, dataSource: null } as ProductBrief;
    const all = JSON.stringify([financialProductLd(p), organizationLd({ name: 'L', path: '/lenders/l', phone: '1800' }), definedTermLd({ term: 'EMI', definition: 'x', path: '/glossary/emi' })]);
    expect(all).not.toMatch(/aggregateRating|ratingValue|review|offers|price/i);
    expect(financialProductLd({ ...p, summary: null })).toBeNull();
  });
});

describe('hreflang urls', () => {
  it('adds and removes ?lang= without disturbing other params', () => {
    expect(withLang('https://x.in/lenders', 'hi')).toBe('https://x.in/lenders?lang=hi');
    expect(withLang('https://x.in/compare/a-vs-b?category=home_loan', 'hi')).toBe('https://x.in/compare/a-vs-b?category=home_loan&lang=hi');
    expect(withLang('https://x.in/lenders?lang=hi', 'en')).toBe('https://x.in/lenders');
    expect(withLang('https://x.in/p?lang=hi&a=1', 'en')).toBe('https://x.in/p?a=1');
  });
});
