import { schedule } from '../../src/modules/calculators/calculators';
import {
  aprBps,
  debtConsolidation,
  emiVsRent,
  foreclosure,
  gstFee,
  healthCover,
  homeEligibility,
  humanLifeValue,
  loanComparison,
  motorIdv,
  prepayment,
  slabTax,
  stepUp,
  taxBenefit,
  TaxConfig,
} from '../../src/modules/calculators/calculators.tools';
import { SETTINGS } from '../../src/modules/settings/settings.registry';

const L = 100_000_00; // Rs 1 lakh in paise
const TAX = SETTINGS['calc.tax_old_regime']!.default as TaxConfig;

describe('prepayment', () => {
  const base = {
    principalMinor: 10 * L,
    rateBps: 1000,
    tenureMonths: 120,
    monthsPaid: 24,
    prepaymentMinor: 2 * L,
    prepaymentFeeBps: 0,
  };
  it('reduce tenure keeps EMI and shortens the loan', () => {
    const r = prepayment({ ...base, mode: 'REDUCE_TENURE' });
    expect(r.newEmiMinor).toBe(r.currentEmiMinor);
    expect(r.remainingMonthsAfter).toBeLessThan(r.remainingMonthsBefore);
    expect(r.interestSavedMinor).toBeGreaterThan(0);
    expect(r.outstandingMinor).toBe(schedule(10 * L, 1000, 120).rows[23]!.closingBalanceMinor);
  });
  it('reduce EMI keeps tenure and lowers EMI; tenure mode saves at least as much interest', () => {
    const e = prepayment({ ...base, mode: 'REDUCE_EMI' });
    const t = prepayment({ ...base, mode: 'REDUCE_TENURE' });
    expect(e.remainingMonthsAfter).toBe(e.remainingMonthsBefore);
    expect(e.newEmiMinor).toBeLessThan(e.currentEmiMinor);
    expect(t.interestSavedMinor).toBeGreaterThanOrEqual(e.interestSavedMinor);
  });
  it('fee reduces the net saving', () => {
    const r = prepayment({ ...base, mode: 'REDUCE_TENURE', prepaymentFeeBps: 200 });
    expect(r.feeMinor).toBe(Math.round((2 * L * 200) / 10_000));
    expect(r.netSavingMinor).toBe(r.interestSavedMinor - r.feeMinor);
  });
  it('paying the whole outstanding closes the loan', () => {
    const out = schedule(10 * L, 1000, 120).rows[23]!.closingBalanceMinor;
    const r = prepayment({ ...base, prepaymentMinor: out, mode: 'REDUCE_TENURE' });
    expect(r.remainingMonthsAfter).toBe(0);
    expect(r.interestAfterMinor).toBe(0);
  });
  it('rejects part-payment above outstanding, zero, and bad month counts', () => {
    expect(() => prepayment({ ...base, prepaymentMinor: 11 * L, mode: 'REDUCE_EMI' })).toThrow(
      RangeError,
    );
    expect(() => prepayment({ ...base, prepaymentMinor: 0, mode: 'REDUCE_EMI' })).toThrow(
      RangeError,
    );
    expect(() => prepayment({ ...base, monthsPaid: 120, mode: 'REDUCE_EMI' })).toThrow(RangeError);
  });
  it('works with a zero rate', () => {
    const r = prepayment({ ...base, rateBps: 0, mode: 'REDUCE_TENURE' });
    expect(r.interestSavedMinor).toBe(0);
    expect(r.remainingMonthsAfter).toBeLessThan(r.remainingMonthsBefore);
  });
});

describe('foreclosure', () => {
  const i = {
    principalMinor: 10 * L,
    rateBps: 1000,
    tenureMonths: 120,
    monthsPaid: 12,
    foreclosureChargeBps: 400,
    floatingRateIndividual: 0 as const,
    otherChargesMinor: 0,
  };
  it('adds charge plus GST to the outstanding', () => {
    const r = foreclosure(i, 1800);
    expect(r.foreclosureChargeMinor).toBe(Math.round((r.outstandingMinor * 400) / 10_000));
    expect(r.gstMinor).toBe(Math.round((r.foreclosureChargeMinor * 1800) / 10_000));
    expect(r.amountToCloseMinor).toBe(r.outstandingMinor + r.totalChargesMinor);
  });
  it('floating-rate individual flag zeroes the charge', () => {
    const r = foreclosure({ ...i, floatingRateIndividual: 1 }, 1800);
    expect(r.foreclosureChargeMinor).toBe(0);
    expect(r.netSavingMinor).toBe(r.remainingInterestMinor);
  });
  it('month 0 outstanding is the principal', () => {
    expect(foreclosure({ ...i, monthsPaid: 0 }, 0).outstandingMinor).toBe(10 * L);
  });
});

describe('loan comparison and APR', () => {
  it('APR equals the rate when there are no fees and is higher with fees', () => {
    const s = schedule(5 * L, 1200, 60);
    expect(Math.abs(aprBps(5 * L, s.emiMinor, 60) - 1200)).toBeLessThanOrEqual(1);
    expect(aprBps(5 * L - 50_000_00 / 10, s.emiMinor, 60)).toBeGreaterThan(1200);
  });
  it('picks the cheapest by total cost including fees and GST', () => {
    const a = {
      principalMinor: 5 * L,
      rateBps: 1100,
      tenureMonths: 60,
      processingFeeBps: 0,
      otherFeesMinor: 0,
    };
    const b = { ...a, rateBps: 1000, processingFeeBps: 500 };
    const r = loanComparison([a, b], 1800);
    expect(r.loans).toHaveLength(2);
    const cost = (k: number) => r.loans[k]!.totalCostMinor;
    expect(r.cheapestLabel).toBe(cost(0) <= cost(1) ? 'Loan A' : 'Loan B');
    expect(r.loans[1]!.feesMinor).toBe(Math.round(0.05 * 5 * L) + Math.round(0.05 * 5 * L * 0.18));
  });
  it('requires 2 or 3 loans and rejects fees above the principal', () => {
    const a = {
      principalMinor: 5 * L,
      rateBps: 1100,
      tenureMonths: 60,
      processingFeeBps: 0,
      otherFeesMinor: 0,
    };
    expect(() => loanComparison([a], 0)).toThrow(RangeError);
    expect(() => loanComparison([a, a, a, a], 0)).toThrow(RangeError);
    expect(() => loanComparison([a, { ...a, otherFeesMinor: 6 * L }], 0)).toThrow(RangeError);
  });
});

describe('home loan eligibility', () => {
  const base = {
    age: 30,
    monthlyIncomeMinor: 1 * L,
    coApplicantIncomeMinor: 0,
    existingEmiMinor: 0,
    foirPercent: 50,
    rateBps: 850,
    tenureMonths: 240,
    propertyValueMinor: null,
  };
  it('income-based limit shrinks with existing EMIs', () => {
    const a = homeEligibility(base);
    const b = homeEligibility({ ...base, existingEmiMinor: 20_000_00 });
    expect(a.eligibleLoanMinor).toBeGreaterThan(b.eligibleLoanMinor);
    expect(a.maxEmiMinor).toBe(50_000_00);
    expect(a.emiMinor).toBeLessThanOrEqual(a.maxEmiMinor);
  });
  it('LTV caps the loan for a cheap property and reports the down payment', () => {
    const r = homeEligibility({ ...base, propertyValueMinor: 20 * L });
    expect(r.eligibleLoanMinor).toBe(18 * L); // 90% band up to Rs 30 lakh
    expect(r.limitingFactor).toMatch(/LTV/);
    expect(r.downPaymentMinor).toBe(2 * L);
  });
  it('shortens tenure by maximum age and refuses when almost nothing is left', () => {
    expect(homeEligibility({ ...base, age: 55 }).tenureUsedMonths).toBe(180);
    expect(() => homeEligibility({ ...base, age: 70 })).toThrow(RangeError);
  });
  it('no headroom gives zero', () => {
    expect(homeEligibility({ ...base, existingEmiMinor: 60_000_00 }).eligibleLoanMinor).toBe(0);
  });
});

describe('tax benefit', () => {
  it('slab tax: nil under 2.5L, rebate to 5L, cess added', () => {
    expect(slabTax(2 * L, TAX)).toBe(0);
    expect(slabTax(5 * L, TAX)).toBe(0); // 12,500 tax fully rebated
    expect(slabTax(10 * L, TAX)).toBe(Math.round(((12_500_00 + 100_000_00) * 104) / 100)); // 5%*2.5L + 20%*5L = 1.125L; +4% cess
  });
  it('caps deductions and computes the saving', () => {
    const r = taxBenefit(
      {
        taxableIncomeBeforeMinor: 20 * L,
        principalRepaidMinor: 2 * L,
        other80cMinor: 0,
        homeLoanInterestMinor: 3 * L,
        selfOccupied: 1,
        educationLoanInterestMinor: 0,
      },
      TAX,
    );
    expect(r.deduction80cMinor).toBe(1.5 * L);
    expect(r.deduction24bMinor).toBe(2 * L);
    expect(r.taxSavingMinor).toBeGreaterThan(0);
    expect(r.taxBeforeMinor - r.taxAfterMinor).toBe(r.taxSavingMinor);
  });
  it('other 80C investments use up the room; 80E is uncapped by default', () => {
    const r = taxBenefit(
      {
        taxableIncomeBeforeMinor: 20 * L,
        principalRepaidMinor: 1 * L,
        other80cMinor: 1.5 * L,
        homeLoanInterestMinor: 0,
        selfOccupied: 1,
        educationLoanInterestMinor: 4 * L,
      },
      TAX,
    );
    expect(r.deduction80cMinor).toBe(0);
    expect(r.deduction80eMinor).toBe(4 * L);
  });
  it('zero everything saves nothing', () => {
    const r = taxBenefit(
      {
        taxableIncomeBeforeMinor: 0,
        principalRepaidMinor: 0,
        other80cMinor: 0,
        homeLoanInterestMinor: 0,
        selfOccupied: 1,
        educationLoanInterestMinor: 0,
      },
      TAX,
    );
    expect(r.taxSavingMinor).toBe(0);
  });
});

describe('debt consolidation', () => {
  const debts = [
    { balanceMinor: 3 * L, rateBps: 2400, remainingMonths: 36 },
    { balanceMinor: 2 * L, rateBps: 1800, remainingMonths: 24 },
  ];
  it('lower rate saves money; fees are included', () => {
    const r = debtConsolidation(
      { debts, newRateBps: 1200, newTenureMonths: 36, processingFeeBps: 100 },
      1800,
    );
    expect(r.netSavingMinor).toBeGreaterThan(0);
    expect(r.feesMinor).toBe(
      Math.round(5 * L * 0.01) + Math.round(Math.round(5 * L * 0.01) * 0.18),
    );
  });
  it('a worse rate shows extra cost; 1 to 3 debts only', () => {
    expect(
      debtConsolidation({ debts, newRateBps: 3000, newTenureMonths: 36, processingFeeBps: 0 }, 0)
        .netSavingMinor,
    ).toBeLessThan(0);
    expect(() =>
      debtConsolidation(
        { debts: [], newRateBps: 1000, newTenureMonths: 12, processingFeeBps: 0 },
        0,
      ),
    ).toThrow(RangeError);
  });
});

describe('EMI vs rent', () => {
  const base = {
    propertyPriceMinor: 80 * L,
    downPaymentMinor: 16 * L,
    loanRateBps: 850,
    tenureMonths: 240,
    monthlyRentMinor: 25_000_00,
    rentIncreaseBps: 500,
    appreciationBps: 500,
    upkeepBpsOfPricePerYear: 100,
    investmentReturnBps: 800,
    horizonYears: 15,
  };
  it('produces one point per year and is deterministic', () => {
    const a = emiVsRent(base);
    expect(a.yearly).toHaveLength(15);
    expect(emiVsRent(base).buyNetWorthMinor).toBe(a.buyNetWorthMinor);
  });
  it('higher appreciation improves buying', () => {
    expect(emiVsRent({ ...base, appreciationBps: 900 }).buyNetWorthMinor).toBeGreaterThan(
      emiVsRent(base).buyNetWorthMinor,
    );
  });
  it('rejects horizon beyond tenure and down payment >= price', () => {
    expect(() => emiVsRent({ ...base, horizonYears: 25 })).toThrow(RangeError);
    expect(() => emiVsRent({ ...base, downPaymentMinor: 80 * L })).toThrow(RangeError);
  });
});

describe('step-up / flexi EMI', () => {
  it('0% step-up and no interest-only equals the regular schedule interest', () => {
    const r = stepUp({
      principalMinor: 20 * L,
      rateBps: 900,
      tenureMonths: 120,
      stepUpBps: 0,
      interestOnlyMonths: 0,
    });
    expect(Math.abs(r.totalInterestMinor - r.regularInterestMinor)).toBeLessThan(200);
  });
  it('step-up starts lower and costs more interest overall; loan fully repaid', () => {
    const r = stepUp({
      principalMinor: 20 * L,
      rateBps: 900,
      tenureMonths: 120,
      stepUpBps: 1000,
      interestOnlyMonths: 0,
    });
    expect(r.firstEmiMinor).toBeLessThan(r.regularEmiMinor);
    expect(r.totalInterestMinor).toBeGreaterThan(r.regularInterestMinor);
  });
  it('interest-only months are allowed and bounded', () => {
    const r = stepUp({
      principalMinor: 20 * L,
      rateBps: 900,
      tenureMonths: 120,
      stepUpBps: 0,
      interestOnlyMonths: 12,
    });
    expect(r.totalInterestMinor).toBeGreaterThan(r.regularInterestMinor);
    expect(() =>
      stepUp({
        principalMinor: 20 * L,
        rateBps: 900,
        tenureMonths: 12,
        stepUpBps: 0,
        interestOnlyMonths: 12,
      }),
    ).toThrow(RangeError);
  });
});

describe('health cover, HLV, motor, GST', () => {
  const health = SETTINGS['calc.health_cover_model']!.default as Parameters<typeof healthCover>[1];
  it('health cover scales with tier, family and age, net of employer cover', () => {
    const base = {
      cityTier: 1 as const,
      adults: 2,
      children: 1,
      eldestAge: 35,
      employerCoverMinor: 0,
    };
    const a = healthCover(base, health);
    expect(a.suggestedCoverMinor).toBeGreaterThanOrEqual(10 * L);
    expect(a.suggestedCoverMinor % health.roundToMinor).toBe(0);
    expect(healthCover({ ...base, cityTier: 3 }, health).suggestedCoverMinor).toBeLessThanOrEqual(
      a.suggestedCoverMinor,
    );
    expect(healthCover({ ...base, eldestAge: 60 }, health).suggestedCoverMinor).toBeGreaterThan(
      a.suggestedCoverMinor,
    );
    expect(healthCover({ ...base, employerCoverMinor: 1000 * L }, health).gapMinor).toBe(0);
    expect(() => healthCover({ ...base, adults: 0 }, health)).toThrow(RangeError);
  });
  it('HLV reduces with existing cover and never goes negative', () => {
    const base = {
      age: 30,
      retirementAge: 60,
      annualIncomeMinor: 12 * L,
      personalExpensePercent: 30,
      incomeGrowthBps: 500,
      discountRateBps: 700,
      liabilitiesMinor: 20 * L,
      goalsMinor: 0,
      existingCoverMinor: 0,
      savingsMinor: 0,
    };
    const a = humanLifeValue(base);
    expect(a.suggestedCoverMinor).toBeGreaterThan(0);
    expect(humanLifeValue({ ...base, existingCoverMinor: 100_000 * L }).suggestedCoverMinor).toBe(
      0,
    );
    expect(() => humanLifeValue({ ...base, retirementAge: 30 })).toThrow(RangeError);
  });
  const motor = SETTINGS['calc.motor_depreciation']!.default as Parameters<typeof motorIdv>[1];
  it('motor IDV uses the age band and NCB slab; new cars take 5%', () => {
    const r = motorIdv(
      {
        listedPriceMinor: 10 * L,
        vehicleAgeMonths: 3,
        accessoriesMinor: 0,
        claimFreeYears: 3,
        ownDamagePremiumMinor: 20_000_00,
      },
      motor,
    );
    expect(r.indicativeIdvMinor).toBe(9.5 * L);
    expect(r.ncbBps).toBe(3500);
    expect(r.ncbDiscountMinor).toBe(7_000_00);
    expect(r.indicative).toBe(true);
    const old = motorIdv(
      {
        listedPriceMinor: 10 * L,
        vehicleAgeMonths: 40,
        accessoriesMinor: 50_000_00,
        claimFreeYears: 0,
        ownDamagePremiumMinor: 0,
      },
      motor,
    );
    expect(old.depreciationBps).toBe(4000);
    expect(old.ncbBps).toBe(0);
    expect(old.indicativeIdvMinor).toBe(6 * L + 50_000_00);
  });
  it('GST on fees: exclusive and inclusive are consistent', () => {
    const ex = gstFee(
      {
        loanAmountMinor: 10 * L,
        processingFeeBps: 100,
        flatFeeMinor: 0,
        otherFeesMinor: 0,
        feesIncludeGst: 0,
      },
      1800,
    );
    expect(ex.feesBeforeGstMinor).toBe(10_000_00);
    expect(ex.gstMinor).toBe(1_800_00);
    const inc = gstFee(
      {
        loanAmountMinor: 10 * L,
        processingFeeBps: 100,
        flatFeeMinor: 0,
        otherFeesMinor: 0,
        feesIncludeGst: 1,
      },
      1800,
    );
    expect(inc.totalFeesMinor).toBe(10_000_00);
    expect(inc.feesBeforeGstMinor + inc.gstMinor).toBe(inc.totalFeesMinor);
    expect(() =>
      gstFee(
        {
          loanAmountMinor: 100_00,
          processingFeeBps: 0,
          flatFeeMinor: 200_00,
          otherFeesMinor: 0,
          feesIncludeGst: 0,
        },
        0,
      ),
    ).toThrow(RangeError);
  });
});
