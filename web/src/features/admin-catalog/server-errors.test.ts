import { describe, expect, it } from 'vitest';
import { mapServerMessages } from './server-errors';

describe('mapServerMessages', () => {
  it('maps dotted paths and renamed unit fields', () => {
    const m = mapServerMessages(['loan.loanType must be longer than or equal to 2 characters', 'loan.minAmountMinor must not be less than 0', 'attributes.0.key must match /x/ regular expression', 'each value in benefits must be shorter than or equal to 300 characters', 'Slug already in use']);
    expect(m.fields['loan.loanType']).toMatch(/longer/); expect(m.fields['loan.minAmount']).toBeDefined(); expect(m.fields['attributes.0.key']).toBeDefined(); expect(m.fields.benefits).toBeDefined();
    expect(m.general).toEqual(['Slug already in use']);
  });
});
