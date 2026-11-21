import { emiMinor } from '../../src/modules/calculators/calculators';
import { insuranceValue, loanValue } from '../../src/modules/products/value';

const loan = {
  minRateBps: 1050,
  maxRateBps: 2400,
  processingFeeBpsMin: 150,
  processingFeeBpsMax: 200,
  minAmountMinor: 5_000_000,
  maxAmountMinor: 400_000_000,
  minTenureMonths: 12,
  maxTenureMonths: 84,
};

describe('loan value', () => {
  it('uses the same EMI as the calculator, at both ends of the published rate range', () => {
    const v = loanValue(loan, 50_000_000, 36);
    if (!v.available) throw new Error('expected a value');
    expect(v.atLowestRate.emiMinor).toBe(emiMinor(50_000_000, 1050, 36));
    expect(v.atHighestRate.emiMinor).toBe(emiMinor(50_000_000, 2400, 36));
    expect(v.atHighestRate.totalInterestMinor).toBeGreaterThan(v.atLowestRate.totalInterestMinor);
    // interest equals total paid minus principal: the calculator and the comparison agree
    expect(v.atLowestRate.emiMinor * 36 - 50_000_000).toBeGreaterThan(
      v.atLowestRate.totalInterestMinor - 100,
    );
    expect(v.atLowestRate.processingFeeMinor).toBe(750_000); // 1.5% of 5,00,000 rupees in paise
    expect(v.atLowestRate.totalCostMinor).toBe(v.atLowestRate.totalInterestMinor + 750_000);
    expect(v.assumes).toContain('lender decides the rate');
  });

  it('gives a reason, never a zero, when the rate is not published', () => {
    expect(loanValue({ ...loan, minRateBps: null }, 50_000_000, 36)).toEqual({
      available: false,
      reason: expect.stringContaining('not published'),
    });
  });

  it('refuses an amount or tenure the product does not offer', () => {
    expect(loanValue(loan, 100, 36)).toMatchObject({ available: false });
    expect(loanValue(loan, 50_000_000, 200)).toMatchObject({
      available: false,
      reason: expect.stringContaining('longer'),
    });
  });

  it('leaves the fee out of the cost when it is not published, rather than counting it as 0', () => {
    const v = loanValue({ ...loan, processingFeeBpsMin: null }, 50_000_000, 36);
    if (!v.available) throw new Error('expected a value');
    expect(v.atLowestRate.processingFeeMinor).toBeNull();
  });
});

describe('insurance value', () => {
  it('computes cover per 1,000 of premium and adjusts for the waiting period', () => {
    const v = insuranceValue({
      minCoverMinor: 50_000_000,
      premiumFromMinor: 1_000_000,
      waitingPeriodDays: 73,
    });
    if (!v.available) throw new Error('expected a value');
    expect(v.coverPer1000PremiumMinor).toBe(50_000);
    expect(v.adjustedCoverPer1000PremiumMinor).toBe(40_000); // 292 of 365 days covered = 0.8
    expect(v.assumes).toContain('minimum cover');
  });

  it('does not assume a waiting period of zero when it is not published', () => {
    const v = insuranceValue({
      minCoverMinor: 50_000_000,
      premiumFromMinor: 1_000_000,
      waitingPeriodDays: null,
    });
    if (!v.available) throw new Error('expected a value');
    expect(v.adjustedCoverPer1000PremiumMinor).toBeNull();
  });

  it('says why when the premium or the cover is not published', () => {
    expect(
      insuranceValue({ minCoverMinor: 1, premiumFromMinor: null, waitingPeriodDays: 0 }),
    ).toMatchObject({ available: false, reason: expect.stringContaining('premium') });
    expect(
      insuranceValue({ minCoverMinor: null, premiumFromMinor: 1, waitingPeriodDays: 0 }),
    ).toMatchObject({ available: false, reason: expect.stringContaining('cover') });
  });
});
