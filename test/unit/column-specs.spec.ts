import { Prisma } from '../../src/generated/prisma/client';
import {
  columnsFor,
  Family,
  GROUPS,
  provenanceKey,
} from '../../src/modules/catalog-data/column-specs';
import { READ_MAP } from '../../src/modules/catalog-data/column-specs/read-map';
import { readMap } from '../../scripts/column-read-map';

// product_categories.key and vertical as seeded; if a category is added, add it here (the test then covers it).
const LOAN = [
  'business_loan',
  'car_loan',
  'credit_card',
  'education_loan',
  'gold_loan',
  'home_loan',
  'home_loan_balance_transfer',
  'loan_against_property',
  'loan_against_securities',
  'personal_loan',
  'two_wheeler_loan',
];
const INSURANCE = [
  'car_insurance',
  'critical_illness_insurance',
  'health_insurance',
  'home_insurance',
  'personal_accident_insurance',
  'savings_insurance',
  'term_insurance',
  'travel_insurance',
  'two_wheeler_insurance',
];
const all: [Family, string][] = [
  ...LOAN.map((k): [Family, string] => ['loan', k]),
  ...INSURANCE.map((k): [Family, string] => ['insurance', k]),
];

const scalar = (model: string): string[] =>
  Object.values(
    (Prisma as unknown as Record<string, Record<string, string> | undefined>)[
      `${model}ScalarFieldEnum`
    ] ?? {},
  );

describe.each(all)('column specs: %s / %s', (family, category) => {
  const cols = columnsFor(family, category);

  it('has columns in every sheet', () => {
    expect(columnsFor(family, category, 'copy').length).toBeGreaterThan(0);
    expect(columnsFor(family, category, 'structured').length).toBeGreaterThan(0);
  });

  it('has unique keys and unique provenance keys', () => {
    expect(new Set(cols.map((c) => c.key)).size).toBe(cols.length);
    expect(new Set(cols.map(provenanceKey)).size).toBe(cols.length);
  });

  it('puts every column in a known group', () => {
    for (const c of cols) expect(GROUPS).toContain(c.group);
  });

  it('maps every column to a field that exists on the entity it writes', () => {
    for (const c of cols) {
      const t = c.target;
      if (
        t.model === 'LoanProductFee' ||
        t.model === 'InsuranceRider' ||
        t.model === 'ProductAttribute'
      )
        continue;
      expect(scalar(t.model)).toContain(t.field);
    }
  });

  it('never uses a dot inside a provenance key', () => {
    // A dot is a path separator in JSON path queries; the convention is a colon (fees:processingFee).
    for (const c of cols) expect(provenanceKey(c).replace(/^[a-z]+:/, '')).not.toContain('.');
  });
});

describe('read map', () => {
  it('matches a fresh scan of the sources (regenerate with scripts/column-read-map.ts if this fails)', () => {
    expect(readMap()).toEqual(READ_MAP);
  });
});
