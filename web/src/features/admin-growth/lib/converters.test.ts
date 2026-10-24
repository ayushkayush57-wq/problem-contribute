import { describe, expect, it } from 'vitest';
import { bpsToPercent, buildRuleBody, minorToRupeesInput, percentToBps, rupeesToMinor, validateTiers, type RuleFormValues } from './converters';

describe('rupee/bps converters', () => {
  it('parses rupees to paise without float error', () => {
    expect(rupeesToMinor('12.5')).toBe(1250); expect(rupeesToMinor('0.07')).toBe(7); expect(rupeesToMinor('1,000')).toBe(100000); expect(rupeesToMinor('-250')).toBe(-25000);
    expect(rupeesToMinor('1.234')).toBeNull(); expect(rupeesToMinor('abc')).toBeNull(); expect(rupeesToMinor('')).toBeNull();
  });
  it('converts percent <-> bps', () => {
    expect(percentToBps('12.5')).toBe(1250); expect(percentToBps('100')).toBe(10000); expect(percentToBps('0.01')).toBe(1); expect(percentToBps('1.234')).toBeNull();
    expect(bpsToPercent(1250)).toBe('12.5'); expect(bpsToPercent(10000)).toBe('100'); expect(bpsToPercent(5)).toBe('0.05');
  });
  it('formats paise strings for editing', () => { expect(minorToRupeesInput('125000')).toBe('1250'); expect(minorToRupeesInput('1250')).toBe('12.5'.replace('.5', '.50')); expect(minorToRupeesInput('5')).toBe('0.05'); expect(minorToRupeesInput(null)).toBe(''); });
});

describe('tier validation', () => {
  it('requires at least one tier', () => expect(validateTiers([]).errors.length).toBe(1));
  it('requires ascending counts and a value per tier', () => {
    expect(validateTiers([{ minCount: '1', fixed: '100', percent: '' }, { minCount: '1', fixed: '90', percent: '' }]).errors[0]).toMatch(/greater than the previous/);
    expect(validateTiers([{ minCount: '1', fixed: '', percent: '' }]).errors[0]).toMatch(/fixed amount, a percent/);
    expect(validateTiers([{ minCount: '0', fixed: '1', percent: '' }]).errors[0]).toMatch(/at least 1/);
  });
  it('converts valid tiers', () => {
    expect(validateTiers([{ minCount: '1', fixed: '100', percent: '' }, { minCount: '10', fixed: '', percent: '2.5' }])).toEqual({ errors: [], tiers: [{ minCount: 1, fixedMinor: 10000 }, { minCount: 10, percentBps: 250 }] });
  });
});

const base: RuleFormValues = { name: 'Rule one', trigger: 'LEAD', model: 'FIXED', scopeKind: '', scopeId: '', fixed: '', percent: '', maxPer: '', priority: '100', effectiveFrom: '2026-11-01T10:00', effectiveTo: '', tiers: [] };
describe('buildRuleBody', () => {
  it('requires model-specific fields', () => {
    expect(buildRuleBody(base).errors.fixed).toBeTruthy();
    expect(buildRuleBody({ ...base, model: 'PERCENT' }).errors.percent).toBeTruthy();
    const h = buildRuleBody({ ...base, model: 'HYBRID' }).errors; expect(h.fixed && h.percent).toBeTruthy();
    expect(buildRuleBody({ ...base, model: 'TIERED' }).errors.tiers).toBeTruthy();
  });
  it('builds a FIXED body in paise', () => {
    const r = buildRuleBody({ ...base, fixed: '250.50', maxPer: '1000' });
    expect(r.body).toMatchObject({ name: 'Rule one', trigger: 'LEAD', model: 'FIXED', fixedMinor: 25050, maxPerConversionMinor: 100000, priority: 100 });
    expect(r.body).not.toHaveProperty('percentBps');
  });
  it('builds PERCENT with bps and scope', () => {
    const id = '0197aaaa-bbbb-7ccc-8ddd-eeeeffff0000';
    expect(buildRuleBody({ ...base, model: 'PERCENT', percent: '2.5', scopeKind: 'campaignId', scopeId: id }).body).toMatchObject({ percentBps: 250, campaignId: id });
    expect(buildRuleBody({ ...base, model: 'PERCENT', percent: '2.5', scopeKind: 'campaignId', scopeId: 'x' }).errors.scopeId).toBeTruthy();
  });
  it('rejects effectiveTo before effectiveFrom', () => { expect(buildRuleBody({ ...base, fixed: '1', effectiveTo: '2026-10-01T10:00' }).errors.effectiveTo).toBeTruthy(); });
});
