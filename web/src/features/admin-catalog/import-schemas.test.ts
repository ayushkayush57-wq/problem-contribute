import { describe, expect, it } from 'vitest';
import { expectedColumns, IMPORT_SCHEMAS } from './import-schemas';

describe('INSURANCE_PRODUCTS column guide', () => {
  const s = IMPORT_SCHEMAS.INSURANCE_PRODUCTS;
  const names = s.columns.map((c) => c.name);
  it('lists the real insurance columns in template order, without duplicates', () => {
    expect(names.slice(0, 30)).toEqual([
      'categoryKey', 'partnerPublicId', 'name', 'slug', 'summary', 'description', 'policyType', 'minCoverMinor', 'maxCoverMinor',
      'minEntryAge', 'maxEntryAge', 'minTermYears', 'maxTermYears', 'premiumFrequencies', 'premiumNote', 'waitingPeriodDays',
      'copayPercent', 'deductibleMinor', 'roomRentLimit', 'exclusions', 'claimProcess', 'renewalTerms', 'documentsRequired',
      'disclaimers', 'benefits', 'partnerApplyUrl', 'metaTitle', 'metaDescription', 'dataSource', 'lastVerifiedAt',
    ]);
    expect(names.slice(30)).toContain('uin');
    expect(names.slice(30)).toContain('riders');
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
  it('PRODUCTS keeps its original 21 columns first, then the optional wave-1 columns, without duplicates', () => {
    const cols = IMPORT_SCHEMAS.PRODUCTS.columns.map((c) => c.name);
    expect(cols.slice(0, 21)).toContain('exclusions');
    expect(cols).toEqual(expect.arrayContaining(['kfsUrl', 'fee_processing_pct', 'rateType']));
    expect(new Set(cols).size).toBe(cols.length);
    expect(expectedColumns('PRODUCTS').required).toEqual(['categoryKey', 'partnerPublicId', 'name', 'dataSource', 'lastVerifiedAt']);
    expect(IMPORT_SCHEMAS.PARTNERS.columns).toHaveLength(7);
  });
});

describe('RATE_SLABS column guide', () => {
  const s = IMPORT_SCHEMAS.RATE_SLABS;
  it('lists the rate-feed columns in template order with the four required ones', () => {
    expect(s.columns.map((c) => c.name)).toEqual(['productSlug', 'version', 'effectiveFrom', 'minScore', 'maxScore', 'minIncome', 'employerCategory', 'minAmount', 'maxAmount', 'minTenure', 'maxTenure', 'rateBps', 'feeBps']);
    expect(expectedColumns('RATE_SLABS').required).toEqual(['productSlug', 'version', 'effectiveFrom', 'rateBps']);
  });
  it('says money columns are whole rupees and that a second person commits', () => {
    expect(s.columns.find((c) => c.name === 'minIncome')?.rule).toMatch(/RUPEES/);
    expect(JSON.stringify(s)).toMatch(/four-eyes/);
  });
});
