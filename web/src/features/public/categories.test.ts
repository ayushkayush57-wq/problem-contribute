import { describe, expect, it } from 'vitest';
import { buildNav } from '@/components/public/nav';
import { categoriesOf, categoryByKey, categoryPath, toCategoryInfo } from './categories';
import { buildLearnQuery } from './pages/Learn';
import type { ApiCategory } from './types';

const api = (key: string, vertical: ApiCategory['vertical'], extra: Partial<ApiCategory> = {}): ApiCategory => ({ key, name: key.toUpperCase(), vertical, sortOrder: 0, productCount: 2, attributes: [], ...extra });
const list = [api('personal_loan', 'LOAN'), api('weird_loan', 'LOAN', { productCount: 0 }), api('term_insurance', 'INSURANCE')].map(toCategoryInfo);

describe('categories from the API', () => {
  it('uses API name/counts and falls back to a generic icon and empty blurb for unknown keys', () => {
    const known = categoryByKey(list, 'personal_loan')!;
    const unknown = categoryByKey(list, 'weird_loan')!;
    expect(known.label).toBe('PERSONAL_LOAN');
    expect(known.blurb).toMatch(/Unsecured/);
    expect(unknown.blurb).toBe('');
    expect(unknown.icon).toBeTruthy();
    expect(unknown.productCount).toBe(0);
  });
  it('does not invent categories the API did not return (no motor_insurance)', () => {
    expect(categoryByKey(list, 'motor_insurance')).toBeUndefined();
    expect(categoriesOf(list, 'INSURANCE').map((c) => c.key)).toEqual(['term_insurance']);
  });
  it('builds category paths by vertical', () => {
    expect(categoryPath({ key: 'a', vertical: 'LOAN' })).toBe('/loans/a');
    expect(categoryPath({ key: 'b', vertical: 'INSURANCE' })).toBe('/insurance/b');
  });
});

describe('navigation', () => {
  it('hides Insurance unless the API says it is enabled', () => {
    expect(buildNav(list, false).map((m) => m.id)).not.toContain('insurance');
    const on = buildNav(list, true);
    expect(on.map((m) => m.id)).toContain('insurance');
    expect(on.find((m) => m.id === 'insurance')!.links.map((l) => l.to)).toContain('/insurance/term_insurance');
  });
  it('lists loan categories from data and links to /learn', () => {
    const nav = buildNav(list, false);
    expect(nav.find((m) => m.id === 'loans')!.links.map((l) => l.to)).toEqual(['/loans/personal_loan', '/loans/weird_loan', '/loans']);
    expect(nav.find((m) => m.id === 'learn')!.links.map((l) => l.to)).toContain('/learn');
  });
});

describe('learn listing query', () => {
  it('asks for articles, trims the search and omits empty search', () => {
    expect(buildLearnQuery('  emi ', 2)).toEqual({ type: 'ARTICLE', page: 2, pageSize: 12, q: 'emi' });
    expect(buildLearnQuery('   ', 1)).toEqual({ type: 'ARTICLE', page: 1, pageSize: 12 });
  });
});
