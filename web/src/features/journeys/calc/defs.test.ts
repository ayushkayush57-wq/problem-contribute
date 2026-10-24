import { describe, expect, it } from 'vitest';
import { calcBySlug, defaultValues, DEFAULT_LIMITS } from './defs';

const emi = calcBySlug('emi')!;
describe('calculator request building', () => {
  it('emits integer paise / bps / months', () => {
    const r = emi.build({ principal: 500000, rate: 10.5, tenure: 60 }, DEFAULT_LIMITS);
    expect(r.body).toEqual({ principalMinor: 50_000_000, rateBps: 1050, tenureMonths: 60 });
  });
  it('rejects out-of-bound input and sends nothing', () => {
    expect(emi.build({ principal: 0, rate: 10, tenure: 12 }, DEFAULT_LIMITS).errors.principal).toBeTruthy();
    expect(emi.build({ principal: 1e11, rate: 10, tenure: 12 }, DEFAULT_LIMITS).body).toBeNull();
    expect(emi.build({ principal: 1000, rate: 101, tenure: 12 }, DEFAULT_LIMITS).errors.rate).toBeTruthy();
    expect(emi.build({ principal: 1000, rate: 10, tenure: 481 }, DEFAULT_LIMITS).errors.tenure).toBeTruthy();
    expect(emi.build({ principal: 1000, rate: 10, tenure: 12.5 }, DEFAULT_LIMITS).errors.tenure).toBeTruthy();
    expect(emi.build({ principal: null, rate: 10, tenure: 12 }, DEFAULT_LIMITS).body).toBeNull();
  });
  it('accepts the exact maximum principal', () => {
    expect(emi.build({ principal: 10_000_000_000, rate: 0, tenure: 1 }, DEFAULT_LIMITS).body?.principalMinor).toBe(1_000_000_000_000);
  });
  it('omits disabled optional balance-transfer tenure', () => {
    const bt = calcBySlug('balance-transfer')!;
    const v = defaultValues(bt.fields(DEFAULT_LIMITS));
    const r = bt.build(v, DEFAULT_LIMITS);
    expect(r.body).not.toBeNull();
    expect(r.body).not.toHaveProperty('newTenureMonths');
    expect(bt.build({ ...v, newTenure: 84 }, DEFAULT_LIMITS).body).toHaveProperty('newTenureMonths', 84);
  });
  it('term cover requires retirement age above age', () => {
    const tc = calcBySlug('term-cover')!;
    const v = defaultValues(tc.fields(DEFAULT_LIMITS));
    expect(tc.build({ ...v, age: 40, retirementAge: 40 }, DEFAULT_LIMITS).errors.retirementAge).toBeTruthy();
    expect(tc.build(v, DEFAULT_LIMITS).body).not.toBeNull();
  });
  it('affordability FOIR is a plain percent number', () => {
    const a = calcBySlug('affordability')!;
    const r = a.build(defaultValues(a.fields(DEFAULT_LIMITS)), DEFAULT_LIMITS);
    expect(r.body?.foirPercent).toBe(50); // plain percent, not bps
  });
});
