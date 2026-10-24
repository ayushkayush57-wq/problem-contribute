import { describe, expect, it } from 'vitest';
import { bpsToPercentText, intOrNull, paiseToRupeeText, percentToBps, rupeesToPaiseInt } from './convert';
import { buildProductPayload, emptyProductForm } from './product-form';

describe('converters', () => {
  it('rupees to paise without float error', () => {
    expect(rupeesToPaiseInt('50000')).toBe(5_000_000);
    expect(rupeesToPaiseInt('1,50,000.50')).toBe(15_000_050);
    expect(rupeesToPaiseInt('0.1')).toBe(10);
    expect(rupeesToPaiseInt('19.99')).toBe(1999);
    expect(rupeesToPaiseInt('')).toBeNull();
    expect(rupeesToPaiseInt('1.234')).toBeNaN();
    expect(rupeesToPaiseInt('-5')).toBeNaN();
    expect(rupeesToPaiseInt('abc')).toBeNaN();
  });
  it('percent to bps', () => {
    expect(percentToBps('10.5')).toBe(1050);
    expect(percentToBps('24')).toBe(2400);
    expect(percentToBps('0.05')).toBe(5);
    expect(percentToBps('')).toBeNull();
    expect(percentToBps('1.999')).toBeNaN();
  });
  it('round trips display values', () => {
    expect(paiseToRupeeText('500000000')).toBe('5000000');
    expect(paiseToRupeeText('15000050')).toBe('150000.50');
    expect(paiseToRupeeText(null)).toBe('');
    expect(bpsToPercentText(1050)).toBe('10.5');
    expect(bpsToPercentText(2400)).toBe('24');
    expect(bpsToPercentText(5)).toBe('0.05');
  });
  it('integers', () => { expect(intOrNull('12')).toBe(12); expect(intOrNull(' ')).toBeNull(); expect(intOrNull('1.5')).toBeNaN(); });
});

describe('buildProductPayload', () => {
  it('sends a full loan block in paise/bps and ints', () => {
    const f = emptyProductForm(); f.name = 'Test loan'; f.categoryId = 'c'; f.partnerId = 'p';
    f.loan.loanType = 'PERSONAL'; f.loan.minAmount = '50000'; f.loan.maxAmount = '5,00,000'; f.loan.minRate = '10.5'; f.loan.maxRate = '24'; f.loan.minTenureMonths = '12'; f.loan.employmentTypes = 'SALARIED, SELF_EMPLOYED';
    const { payload, errors } = buildProductPayload(f, 'LOAN', 'create');
    expect(errors).toEqual({});
    expect(payload.loan).toMatchObject({ loanType: 'PERSONAL', minAmountMinor: 5_000_000, maxAmountMinor: 50_000_000, minRateBps: 1050, maxRateBps: 2400, minTenureMonths: 12, employmentTypes: ['SALARIED', 'SELF_EMPLOYED'] });
    expect(payload.insurance).toBeUndefined();
    expect(payload.categoryId).toBe('c');
  });
  it('update omits category/partner and flags errors by path', () => {
    const f = emptyProductForm(); f.name = 'Test loan'; f.loan.loanType = 'P'; f.loan.minRate = '30'; f.loan.maxRate = '20'; f.partnerApplyUrl = 'http://x.test';
    const { payload, errors } = buildProductPayload(f, 'LOAN', 'update');
    expect(payload.categoryId).toBeUndefined();
    expect(errors['loan.loanType']).toBeDefined(); expect(errors['loan.maxRate']).toBeDefined(); expect(errors.partnerApplyUrl).toBeDefined();
  });
});
