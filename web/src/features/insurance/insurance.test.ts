import { describe, expect, it } from 'vitest';
import { comparisonRows, defaultSelected, filtersFromParams, filtersToParams, repricePaise, DEFAULT_FILTERS } from './lib';
import { resultsParams } from './api';
import { VERTICAL_DEFS, contactSchema, validateStep, type Member } from './verticals';
import { quoteVerticalFor } from './components/QuoteEntry';
import type { Features, Quote } from './types';

const feats = (o: Partial<Features> = {}): Features => ({
  planName: 'P', insurerName: 'I', uin: null, csr: null, networkHospitals: null, networkGarages: null, cashless: null, roomRent: null, copayPercent: null, waitingPeriodDays: null,
  preHospDays: null, postHospDays: null, dayCareCount: null, restorationBenefit: null, noClaimBonusBps: null, ncbBps: null, ayushCovered: null, opdCovered: null, maternityCovered: null,
  lifelongRenewal: null, freeLookDays: null, zeroDepAvailable: null, smokerDifferentiated: null, payoutOptions: null, tripType: null, geography: null, brochureUrl: null, policyWordingUrl: null,
  exclusions: [], notSupplied: [], highlights: [], ...o,
});
const quote = (id: string, base: string, o: Partial<Quote> = {}, f: Partial<Features> = {}): Quote => ({
  id, status: 'QUOTED', insurer: { id: `prt_${id}`, name: `Insurer ${id}` }, planName: `Plan ${id}`, product: null,
  premium: { totalMinor: '0', basePremiumMinor: base, gstMinor: '0', gstBps: 1800, period: 'ANNUAL', discounts: [], riders: [{ key: 'a', label: 'A', premiumMinor: '10000', selected: true }, { key: 'b', label: 'B', premiumMinor: '20000', selected: false }] },
  sumInsuredMinor: '100000000', termYears: 1, features: feats(f), simulated: true, disclaimers: [], quotedAt: null, expiresAt: null, selected: null, ...o,
});

describe('repricePaise', () => {
  it('adds only selected add-ons, then GST once, with half-up rounding in paise', () => {
    const q = quote('1', '100000');
    expect(repricePaise(q, defaultSelected(q))).toEqual({ subtotal: 110000n, gst: 19800n, total: 129800n });
    expect(repricePaise(q, new Set(['a', 'b']))).toMatchObject({ subtotal: 130000n, total: 153400n });
    expect(repricePaise(q, new Set())).toMatchObject({ subtotal: 100000n, gst: 18000n });
    expect(repricePaise(quote('2', '5'), new Set()).gst).toBe(1n); // 0.9 paise rounds up
  });
});

describe('comparisonRows', () => {
  it('shows "not supplied" as null, flags differing rows and drops rows nobody supplies', () => {
    const rows = comparisonRows([quote('1', '100000', {}, { restorationBenefit: true, copayPercent: 0 }), quote('2', '200000', {}, { restorationBenefit: false })]);
    const get = (k: string) => rows.find((r) => r.key === k);
    expect(get('restore')).toMatchObject({ cells: ['Yes', 'No'], differs: true });
    expect(get('copay')).toMatchObject({ cells: ['0%', null], differs: true });
    expect(get('premium')!.differs).toBe(true);
    expect(get('ayush')).toBeUndefined(); // nobody supplied it
  });
  it('prices each column with its own selected add-ons', () => {
    const q1 = quote('1', '100000');
    const withAll = new Map([[q1.id, new Set(['a', 'b'])]]);
    expect(comparisonRows([q1, quote('2', '100000')], withAll).find((r) => r.key === 'premium')!.cells[0]).not.toBe(comparisonRows([q1, quote('2', '100000')]).find((r) => r.key === 'premium')!.cells[0]);
  });
  it('formats CSR with year and source, never bare', () => {
    const rows = comparisonRows([quote('1', '1', {}, { csr: { bps: 9800, year: 2024, source: 'IRDAI annual report' } }), quote('2', '1')]);
    expect(rows.find((r) => r.key === 'csr')!.cells).toEqual(['98% (FY2024), IRDAI annual report', null]);
  });
});

describe('filters <-> URL', () => {
  it('round-trips and rejects junk', () => {
    const f = { ...DEFAULT_FILTERS, insurer: ['prt_a'], features: ['cashless'], maxPremiumRupees: '20000', minCsrBps: '9500', sort: 'csr' };
    expect(filtersFromParams(new URLSearchParams(filtersToParams(f)))).toEqual(f);
    expect(filtersFromParams(new URLSearchParams('sort=evil&maxPremium=abc&minCsr=-1'))).toEqual(DEFAULT_FILTERS);
  });
  it('sends paise and csv to the API', () => {
    expect(resultsParams({ ...DEFAULT_FILTERS, insurer: ['a', 'b'], maxPremiumRupees: '20000' })).toMatchObject({ insurer: 'a,b', maxPremium: '2000000', sort: 'premium_asc' });
  });
});

describe('declarative vertical forms', () => {
  const member = (o: Partial<Member>): Member => ({ relation: 'self', age: '30', gender: 'M', preExisting: [], ...o });
  it('health: requires an adult, ages and no duplicate spouse', () => {
    const s = VERTICAL_DEFS.health.steps[0]!.schema;
    expect(validateStep(s, { members: [member({ age: '5', relation: 'son' })] }).members).toMatch(/adult/);
    expect(validateStep(s, { members: [member({}), member({ relation: 'spouse' }), member({ relation: 'spouse' })] }).members ?? '').toMatch(/spouse/);
    expect(validateStep(s, { members: [member({ age: '' })] })['members.0.age']).toBeTruthy();
    expect(validateStep(s, { members: [member({})] })).toEqual({});
  });
  it('health: maps to the canonical request in paise', () => {
    const v = { ...VERTICAL_DEFS.health.defaults(), members: [member({ preExisting: ['thyroid'] })], pincode: '560001', sumInsured: '1000000' };
    expect(VERTICAL_DEFS.health.toRequest(v)).toEqual({ members: [{ relation: 'self', age: 30, gender: 'M', preExisting: ['thyroid'] }], pincode: '560001', sumInsuredMinor: 100000000, policyStructure: 'floater' });
  });
  it('term: age window and income are validated; smoker becomes boolean', () => {
    const [about, work] = VERTICAL_DEFS.term.steps;
    expect(validateStep(about!.schema, { dob: '1900-01-01', gender: 'M', smoker: 'no' }).dob).toMatch(/18 and 65/);
    expect(validateStep(work!.schema, { income: '5000', education: 'graduate', occupation: 'salaried' }).income).toBeTruthy();
    const body = VERTICAL_DEFS.term.toRequest({ ...VERTICAL_DEFS.term.defaults(), dob: '1990-01-01', gender: 'F', smoker: 'yes', income: '24,00,000' }) as Record<string, unknown>;
    expect(body).toMatchObject({ smoker: true, annualIncomeMinor: 240000000, coverMinor: 1000000000, termYears: 30 });
  });
  it('car: registration format, optional previous policy, custom IDV', () => {
    const [vehicle, previous, cover] = VERTICAL_DEFS.car.steps;
    expect(validateStep(vehicle!.schema, { registrationNumber: 'nope', make: 'a', model: 'b', variant: 'c', registrationYear: '2020', city: 'x' }).registrationNumber).toBeTruthy();
    expect(validateStep(vehicle!.schema, { registrationNumber: 'ka 01 ab 1234', make: 'a', model: 'b', variant: 'c', registrationYear: '2020', city: 'x' })).toEqual({});
    expect(validateStep(previous!.schema, { hasPrevious: 'yes', ncbPercent: '0', expiryDate: '', claimLastYear: 'no' }).expiryDate).toBeTruthy();
    expect(validateStep(previous!.schema, { hasPrevious: 'no', ncbPercent: '0', expiryDate: '', claimLastYear: 'no' })).toEqual({});
    expect(validateStep(cover!.schema, { planType: 'comprehensive', idvMode: 'custom', idvCustom: '', addOns: [] }).idvCustom).toBeTruthy();
    const body = VERTICAL_DEFS.car.toRequest({ ...VERTICAL_DEFS.car.defaults(), registrationNumber: 'ka 01 ab 1234', make: 'M', model: 'X', variant: 'V', city: 'C', hasPrevious: 'no', idvMode: 'custom', idvCustom: '500000', addOns: ['zero_dep'] }) as Record<string, unknown>;
    expect(body).toMatchObject({ registrationNumber: 'KA01AB1234', previousPolicy: null, idv: { mode: 'custom', customMinor: 50000000 }, addOns: ['zero_dep'] });
  });
  it('travel: date order and traveller ages', () => {
    const [trip, travellers] = VERTICAL_DEFS.travel.steps;
    const t = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const earlier = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    expect(validateStep(trip!.schema, { destinations: 'France', startDate: t, endDate: earlier, tripType: 'single' }).endDate).toMatch(/on or after/);
    expect(validateStep(trip!.schema, { destinations: 'France', startDate: '2001-01-01', endDate: t, tripType: 'single' }).startDate).toMatch(/past/);
    expect(validateStep(travellers!.schema, { travellers: [{ age: '' }] })['travellers.0.age']).toBeTruthy();
    const body = VERTICAL_DEFS.travel.toRequest({ ...VERTICAL_DEFS.travel.defaults(), destinations: 'France, Italy', startDate: t, endDate: t, travellers: [{ age: '30' }] }) as Record<string, unknown>;
    expect(body).toMatchObject({ destinations: ['France', 'Italy'], travellers: [{ age: 30 }], medicalCoverUsd: 100000 });
  });
  it('contact: accepts +91 mobiles, rejects short numbers', () => {
    expect(validateStep(contactSchema, { name: 'Asha Rao', mobile: '+91 98765 43210', email: '' })).toEqual({});
    expect(validateStep(contactSchema, { name: 'A', mobile: '12345', email: 'bad' })).toHaveProperty('mobile');
  });
});

describe('entry-point mapping', () => {
  it('maps catalogue policy types and category keys to quote verticals', () => {
    expect(quoteVerticalFor('HEALTH')).toBe('health');
    expect(quoteVerticalFor('TERM_LIFE')).toBe('term');
    expect(quoteVerticalFor('TWO_WHEELER')).toBe('two_wheeler');
    expect(quoteVerticalFor('MOTOR_CAR')).toBe('car');
    expect(quoteVerticalFor(null, 'travel_insurance')).toBe('travel');
    expect(quoteVerticalFor('HOME')).toBeNull();
  });
});
