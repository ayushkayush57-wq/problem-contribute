import { describe, expect, it } from 'vitest';
import { buildProductQuery, rupeesToMinor } from './filters';

const base = { q: '', city: '', amount: '', sort: '' };
describe('rupeesToMinor', () => {
  it('converts', () => { expect(rupeesToMinor('5,00,000')).toBe(50_000_000); expect(rupeesToMinor('250.5')).toBe(25_050); });
  it('rejects junk', () => { expect(rupeesToMinor('abc')).toBeUndefined(); expect(rupeesToMinor('-5')).toBeUndefined(); expect(rupeesToMinor('')).toBeUndefined(); });
});
describe('buildProductQuery', () => {
  it('maps filters', () => {
    expect(buildProductQuery({ category: 'personal_loan' }, { q: ' hdfc ', city: 'Pune', amount: '100000', sort: 'rate_asc' }, 2))
      .toEqual({ category: 'personal_loan', q: 'hdfc', city: 'Pune', amountMinor: 10_000_000, sort: 'rate_asc', page: 2, pageSize: 12 });
  });
  it('omits empty and invalid values', () => {
    expect(buildProductQuery({ vertical: 'LOAN' }, { ...base, sort: 'bogus', amount: 'x' }, 0)).toEqual({ vertical: 'LOAN', page: 1, pageSize: 12 });
  });
});
