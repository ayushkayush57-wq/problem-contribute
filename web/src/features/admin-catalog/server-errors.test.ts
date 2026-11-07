import { describe, expect, it } from 'vitest';
import { mapServerMessages } from './server-errors';

describe('mapServerMessages', () => {
  it('maps dotted paths and renamed unit fields', () => {
    const m = mapServerMessages(['loan.loanType must be longer than or equal to 2 characters', 'loan.minAmountMinor must not be less than 0', 'attributes.0.key must match /x/ regular expression', 'each value in benefits must be shorter than or equal to 300 characters', 'Slug already in use']);
    expect(m.fields['core.loanType']).toMatch(/longer/); expect(m.fields['core.minAmountMinor']).toBeDefined(); expect(m.fields['attributes.0.key']).toBeDefined(); expect(m.fields.benefits).toBeDefined();
    expect(m.general).toEqual(['Slug already in use']);
  });
});

describe('mapServerMessages (E1 paths)', () => {
  it('maps category details, fee and slab rows to their form fields', () => {
    const m = mapServerMessages(['categoryDetails.propertyTypes (Property types): Invalid option', 'fees.0.percentBps must not be greater than 10000', 'rateSlabs.2.rateBps must not be less than 0']);
    expect(m.fields['details.propertyTypes']).toMatch(/Invalid option/);
    expect(m.fields['fees.0.percent']).toBeDefined();
    expect(m.fields['slabs.2.rate']).toBeDefined();
  });
});
