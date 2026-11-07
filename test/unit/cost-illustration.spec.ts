import {
  buildCostIllustration,
  computeEmiMinor,
  computeUpfrontFees,
  effectiveAnnualRateBps,
  FeeInput,
  ILLUSTRATION_LABEL,
  presentCostIllustration,
} from '../../src/modules/products/cost-illustration';

const fee = (o: Partial<FeeInput>): FeeInput => ({
  kind: 'PROCESSING',
  label: 'Processing fee',
  flatMinor: null,
  percentBps: null,
  minMinor: null,
  maxMinor: null,
  gstApplicable: true,
  ...o,
});

describe('cost illustration maths', () => {
  it('computes the standard reducing-balance EMI in integer paise', () => {
    expect(computeEmiMinor(50_000_000n, 1200, 36)).toBe(1_660_715n); // 5,00,000 @ 12% x 36m = 16,607.15
    expect(computeEmiMinor(100_000_000n, 1000, 120)).toBe(1_321_507n); // 10,00,000 @ 10% x 120m = 13,215.07
  });

  it('zero rate divides evenly and rounds half up', () => {
    expect(computeEmiMinor(120_000_000n, 0, 12)).toBe(10_000_000n);
    expect(computeEmiMinor(1000n, 0, 3)).toBe(333n);
  });

  it('rejects impossible input instead of guessing', () => {
    expect(() => computeEmiMinor(0n, 1000, 12)).toThrow(RangeError);
    expect(() => computeEmiMinor(1000n, 1000, 0)).toThrow(RangeError);
    expect(() => computeEmiMinor(1000n, -1, 12)).toThrow(RangeError);
  });

  it('applies percent fees with min/max clamps and GST, flat fees verbatim', () => {
    const p = 50_000_000n; // 5,00,000
    const r = computeUpfrontFees(p, [
      fee({ percentBps: 100 }), // 1% = 5,000
      fee({ kind: 'DOCUMENTATION', label: 'Doc', flatMinor: 99_900n, gstApplicable: false }),
      fee({ kind: 'LEGAL', label: 'Legal', percentBps: 10, minMinor: 200_000n }), // 0.1% = 500 -> min 2,000
      fee({ kind: 'VALUATION', label: 'Val', percentBps: 500, maxMinor: 100_000n }), // 25,000 -> cap 1,000
      fee({ kind: 'LATE_PAYMENT', label: 'Late', percentBps: 200 }),
      fee({ kind: 'CERSAI', label: 'Cersai' }),
    ]);
    expect(r.lines.map((l) => [l.label, l.amountMinor, l.gstMinor])).toEqual([
      ['Processing fee', 500_000n, 90_000n],
      ['Doc', 99_900n, 0n],
      ['Legal', 200_000n, 36_000n],
      ['Val', 100_000n, 18_000n],
    ]);
    expect(r.contingent).toEqual(['Late']);
    expect(r.unquantified).toEqual(['Cersai']);
  });

  it('effective rate equals the nominal rate with no fees and exceeds it with fees', () => {
    const emi = computeEmiMinor(50_000_000n, 1200, 36);
    expect(effectiveAnnualRateBps(50_000_000n, emi, 36)).toBe(1200);
    const withFees = effectiveAnnualRateBps(50_000_000n - 590_000n, emi, 36)!;
    expect(withFees).toBeGreaterThan(1200);
    expect(withFees).toBeLessThan(1500);
  });

  it('builds a labelled, JSON-safe illustration from the product own limits', () => {
    const r = buildCostIllustration(
      {
        loanType: 'PERSONAL',
        minAmountMinor: 5_000_000n,
        maxAmountMinor: 500_000_000n,
        minRateBps: 1200,
        maxRateBps: 2400,
        minTenureMonths: 12,
        maxTenureMonths: 60,
      },
      [fee({ percentBps: 100 })],
    )!;
    expect(r.principalMinor).toBe(50_000_000n);
    expect(r.tenureMonths).toBe(36);
    expect(r.scenarios).toHaveLength(2);
    const s = r.scenarios[0]!;
    expect(s.emiMinor).toBe(1_660_715n);
    expect(s.totalInterestMinor).toBe(1_660_715n * 36n - 50_000_000n);
    expect(s.upfrontFeesMinor).toBe(500_000n);
    expect(s.gstOnFeesMinor).toBe(90_000n);
    expect(s.totalPayableMinor).toBe(1_660_715n * 36n + 590_000n);
    const pub = presentCostIllustration(r)!;
    expect(pub.label).toBe(ILLUSTRATION_LABEL);
    expect(pub.indicative).toBe(true);
    expect(typeof pub.scenarios[0]!.totalPayableMinor).toBe('string');
    expect(() => JSON.stringify(pub)).not.toThrow();
  });

  it('clamps the sample into the product range and never fabricates without a rate', () => {
    const r = buildCostIllustration(
      {
        loanType: 'HOME',
        minAmountMinor: 100_000_000n,
        maxAmountMinor: 200_000_000n,
        minRateBps: 850,
        maxRateBps: 850,
        minTenureMonths: 60,
        maxTenureMonths: 120,
      },
      [],
    )!;
    expect(r.principalMinor).toBe(200_000_000n); // sample 50,00,000 clamped to the 20,00,000 max
    expect(r.tenureMonths).toBe(120);
    expect(r.scenarios).toHaveLength(1);
    expect(r.feesSupplied).toBe(false);
    expect(
      buildCostIllustration(
        {
          loanType: 'HOME',
          minAmountMinor: null,
          maxAmountMinor: null,
          minRateBps: null,
          maxRateBps: null,
          minTenureMonths: null,
          maxTenureMonths: null,
        },
        [],
      ),
    ).toBeNull();
  });
});
