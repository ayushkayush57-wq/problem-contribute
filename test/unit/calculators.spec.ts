import {
  affordability,
  balanceTransfer,
  emiMinor,
  schedule,
  termCoverNeed,
} from '../../src/modules/calculators/calculators';

describe('calculators', () => {
  it('EMI matches the reference value (10 lakh, 10% p.a., 12 months = 87,915.89)', () => {
    expect(emiMinor(100_000_000, 1000, 12)).toBe(8_791_589);
  });

  it('zero interest splits evenly', () => {
    expect(emiMinor(120_000, 0, 12)).toBe(10_000);
  });

  it('schedule: principal repaid exactly, balance ends at 0, totals reconcile', () => {
    for (const [p, r, n] of [
      [100_000_000, 1000, 12],
      [123_456_789, 1475, 37],
      [5_000_000, 2400, 6],
      [999_999_999, 1, 480],
    ] as const) {
      const s = schedule(p, r, n);
      expect(s.rows).toHaveLength(n);
      expect(s.rows.at(-1)!.closingBalanceMinor).toBe(0);
      expect(s.rows.reduce((a, x) => a + x.principalMinor, 0)).toBe(p);
      expect(s.rows.reduce((a, x) => a + x.interestMinor, 0)).toBe(s.totalInterestMinor);
      expect(s.totalPayableMinor).toBe(p + s.totalInterestMinor);
      for (const row of s.rows) expect(Number.isInteger(row.emiMinor)).toBe(true);
    }
  });

  it('rejects out-of-range inputs', () => {
    expect(() => emiMinor(0, 1000, 12)).toThrow(RangeError);
    expect(() => emiMinor(1000, -1, 12)).toThrow(RangeError);
    expect(() => emiMinor(1000, 1000, 0)).toThrow(RangeError);
    expect(() => emiMinor(1000, 1000, 481)).toThrow(RangeError);
    expect(() => emiMinor(1.5, 1000, 12)).toThrow(RangeError);
  });

  it('affordability rounds down and round-trips with EMI', () => {
    const a = affordability({
      monthlyIncomeMinor: 10_000_000,
      existingEmiMinor: 1_000_000,
      foirPercent: 50,
      rateBps: 1000,
      tenureMonths: 60,
    });
    expect(a.maxEmiMinor).toBe(4_000_000);
    expect(emiMinor(a.maxPrincipalMinor, 1000, 60)).toBeLessThanOrEqual(a.maxEmiMinor);
    const none = affordability({
      monthlyIncomeMinor: 1_000_000,
      existingEmiMinor: 600_000,
      foirPercent: 50,
      rateBps: 1000,
      tenureMonths: 60,
    });
    expect(none.maxPrincipalMinor).toBe(0);
  });

  it('balance transfer: lower rate saves, higher rate does not, fees counted', () => {
    const base = {
      outstandingMinor: 500_000_000,
      remainingMonths: 120,
      currentRateBps: 1100,
      newRateBps: 900,
      processingFeeBps: 50,
      otherChargesMinor: 500_000,
    };
    const good = balanceTransfer(base);
    expect(good.netSavingsMinor).toBeGreaterThan(0);
    expect(good.transferCostsMinor).toBe(2_500_000 + 500_000);
    expect(balanceTransfer({ ...base, newRateBps: 1200 }).worthConsidering).toBe(false);
  });

  it('term cover: never negative, capped by years to retirement', () => {
    const t = termCoverNeed({
      age: 55,
      retirementAge: 60,
      annualIncomeMinor: 100_000_000,
      liabilitiesMinor: 0,
      existingCoverMinor: 0,
      savingsMinor: 0,
      incomeMultiple: 15,
    });
    expect(t.incomeMultipleUsed).toBe(5);
    expect(
      termCoverNeed({
        age: 30,
        retirementAge: 60,
        annualIncomeMinor: 1_000_000,
        liabilitiesMinor: 0,
        existingCoverMinor: 999_999_999,
        savingsMinor: 0,
        incomeMultiple: 10,
      }).suggestedCoverMinor,
    ).toBe(0);
  });
});
