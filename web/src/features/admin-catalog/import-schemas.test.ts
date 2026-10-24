import { describe, expect, it } from 'vitest';
import { expectedColumns, IMPORT_SCHEMAS } from './import-schemas';

describe('INSURANCE_PRODUCTS column guide', () => {
  const s = IMPORT_SCHEMAS.INSURANCE_PRODUCTS;
  const names = s.columns.map((c) => c.name);
  it('lists the real insurance columns in template order, without duplicates', () => {
    expect(names).toEqual([
      'categoryKey', 'partnerPublicId', 'name', 'slug', 'summary', 'description', 'policyType', 'minCoverMinor', 'maxCoverMinor',
      'minEntryAge', 'maxEntryAge', 'minTermYears', 'maxTermYears', 'premiumFrequencies', 'premiumNote', 'waitingPeriodDays',
      'copayPercent', 'deductibleMinor', 'roomRentLimit', 'exclusions', 'claimProcess', 'renewalTerms', 'documentsRequired',
      'disclaimers', 'benefits', 'partnerApplyUrl', 'metaTitle', 'metaDescription', 'dataSource', 'lastVerifiedAt',
    ]);
    expect(new Set(names).size).toBe(names.length);
  });
  it('requires exactly the six mandatory columns', () => {
    expect(expectedColumns('INSURANCE_PRODUCTS').required).toEqual(['categoryKey', 'partnerPublicId', 'name', 'policyType', 'dataSource', 'lastVerifiedAt']);
  });
  it('allows attr_<key> columns only for this kind', () => {
    expect(expectedColumns('INSURANCE_PRODUCTS').extra?.test('attr_network_hospitals')).toBe(true);
    expect(expectedColumns('INSURANCE_PRODUCTS').extra?.test('attr_Bad')).toBe(false);
    expect(expectedColumns('PRODUCTS').extra).toBeUndefined();
  });
  it('states the safety rules: indicative premiums, https only, CSV only', () => {
    const text = JSON.stringify(s);
    expect(text).toMatch(/Never fabricate premiums/);
    expect(s.columns.find((c) => c.name === 'partnerApplyUrl')?.rule).toMatch(/https/);
    expect(text).toMatch(/CSV \(UTF-8\)/);
  });
  it('PRODUCTS and PARTNERS guides are unchanged in size', () => {
    expect(IMPORT_SCHEMAS.PRODUCTS.columns).toHaveLength(21);
    expect(IMPORT_SCHEMAS.PARTNERS.columns).toHaveLength(7);
  });
});
