import { describe, expect, it } from 'vitest';
import { feeAmountText, formatFieldValue, fyText, slabProfile, staleness } from './catalogFormat';
import type { PublicSlab } from '../types';

const now = new Date('2026-06-01T00:00:00Z');

describe('staleness', () => {
  it('flags data older than 90 days and treats a missing date as stale', () => {
    expect(staleness('2026-05-01T00:00:00Z', now)).toEqual({ stale: false, ageDays: 31 });
    expect(staleness('2026-03-03T00:00:00Z', now).stale).toBe(false); // exactly 90 days
    expect(staleness('2026-03-02T00:00:00Z', now).stale).toBe(true);
    expect(staleness(null, now)).toEqual({ stale: true, ageDays: null });
    expect(staleness('nonsense', now).stale).toBe(true);
  });
});

describe('fyText', () => {
  it('formats a financial year from its start', () => {
    expect(fyText(2024)).toBe('FY 2024-25');
    expect(fyText(2099)).toBe('FY 2099-00');
  });
});

describe('feeAmountText', () => {
  const base = { flatMinor: null, percentBps: null, minMinor: null, maxMinor: null, gstApplicable: true };
  it('shows percent with bounds, flat amounts, nil, and missing amounts honestly', () => {
    expect(feeAmountText({ ...base, percentBps: 50, minMinor: '1000000', maxMinor: '5000000' })).toBe('0.5% (min ₹10,000, max ₹50,000)');
    expect(feeAmountText({ ...base, flatMinor: '99900' })).toMatch(/999/);
    expect(feeAmountText({ ...base, percentBps: 0 })).toBe('Nil');
    expect(feeAmountText({ ...base, flatMinor: '0' })).toBe('Nil');
    expect(feeAmountText(base)).toBe('Amount not supplied');
  });
});

describe('slabProfile', () => {
  const slab: PublicSlab = { version: 1, effectiveFrom: '2026-01-01', effectiveTo: null, minScore: 750, maxScore: 900, minIncomeMinor: '5000000', employerCategory: 'CAT_A', minLtvBps: null, maxLtvBps: null, minAmountMinor: null, maxAmountMinor: null, minTenureMonths: null, maxTenureMonths: null, rateBps: 850, feeBps: null };
  it('describes the profile, and says all customers when unconstrained', () => {
    expect(slabProfile(slab)).toMatch(/^Credit score 750 to 900, income from .*50,000 a month, employer category CAT_A$/);
    expect(slabProfile({ ...slab, minScore: null, maxScore: null, minIncomeMinor: null, employerCategory: null })).toBe('All customers');
  });
});

describe('formatFieldValue', () => {
  it('formats by field type and returns null for not supplied', () => {
    expect(formatFieldValue({ type: 'bool', unit: null, options: null }, true)).toBe('Yes');
    expect(formatFieldValue({ type: 'percent', unit: null, options: null }, 9000)).toBe('90%');
    expect(formatFieldValue({ type: 'int', unit: 'karat', options: null }, 18)).toBe('18 karat');
    expect(formatFieldValue({ type: 'list', unit: null, options: [{ value: 'READY', label: 'Ready to move' }] }, ['READY', 'PLOT'])).toBe('Ready to move, Plot');
    expect(formatFieldValue({ type: 'enum', unit: null, options: [{ value: 'ABROAD', label: 'Abroad' }] }, 'ABROAD')).toBe('Abroad');
    expect(formatFieldValue({ type: 'money', unit: null, options: null }, 2500000)).toMatch(/25,000/);
    expect(formatFieldValue({ type: 'text', unit: null, options: null }, null)).toBeNull();
    expect(formatFieldValue({ type: 'list', unit: null, options: null }, [])).toBeNull();
    expect(formatFieldValue(undefined, 'x')).toBe('x');
  });
});
