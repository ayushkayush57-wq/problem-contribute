import {
  formatInr,
  ruleChecks,
  ruleFromColumns,
} from '../../src/modules/eligibility/engine/checks';
import { diffRules } from '../../src/modules/eligibility/engine/diff';
import { assess, evaluateAll, verdictOf } from '../../src/modules/eligibility/engine/evaluate';
import {
  aprBps,
  emiMinor,
  feeAmount,
  flatEmiMinor,
  principalForEmi,
} from '../../src/modules/eligibility/engine/money';
import { pickSlab } from '../../src/modules/eligibility/engine/offer';
import {
  ageInMonths,
  bandFloor,
  cityTierOf,
  derive,
  Profile,
  profileSchema,
  scoreBandOf,
} from '../../src/modules/eligibility/engine/profile';
import { parseRule, ruleJsonSchema } from '../../src/modules/eligibility/engine/rule.schema';
import {
  DEFAULT_FOIR_BPS,
  DEFAULT_WEIGHTS,
  EngineConfig,
  LoanTerms,
  PricingSlab,
  ProductInput,
} from '../../src/modules/eligibility/engine/types';
import { EligibilityRule } from '../../src/modules/eligibility/engine/rule.schema';

const NOW = new Date('2026-11-07T00:00:00Z');
const CFG: EngineConfig = {
  weights: DEFAULT_WEIGHTS,
  defaultFoirBps: DEFAULT_FOIR_BPS,
  sponsoredSlots: 1,
};
const rs = (n: number): number => n * 100;

const loanTerms = (o: Partial<LoanTerms> = {}): LoanTerms => ({
  loanType: 'PERSONAL',
  minAmountMinor: rs(50_000),
  maxAmountMinor: rs(2_500_000),
  minRateBps: 1050,
  maxRateBps: 2400,
  minTenureMonths: 12,
  maxTenureMonths: 60,
  processingFeeBpsMin: 50,
  processingFeeBpsMax: 200,
  rateType: null,
  aprMinBps: null,
  aprMaxBps: null,
  minAge: null,
  maxAge: null,
  maxAgeAtMaturity: null,
  employmentTypes: [],
  minMonthlyIncomeMinor: null,
  supportedCities: [],
  minWorkExperienceMonths: null,
  minBusinessVintageMonths: null,
  minTurnoverMinor: null,
  minCreditScore: null,
  minScoreBand: null,
  employerCategories: [],
  maxLtvBps: null,
  instant: null,
  preApprovedAvailable: null,
  digitalProcess: null,
  expectedTatHours: null,
  disbursalHours: null,
  prepaymentPolicy: null,
  foreclosureChargeBps: null,
  segmentFlags: [],
  ...o,
});

let seq = 0;
const product = (
  rule: EligibilityRule,
  o: Partial<ProductInput> = {},
  loan?: Partial<LoanTerms>,
): ProductInput => {
  const id = `p${String(seq++).padStart(4, '0')}`;
  return {
    productId: id,
    slug: id,
    name: `Product ${id}`,
    lender: { id: 'prt_x', name: 'Lender' },
    rule,
    ruleSource: { source: 'PRODUCT_COLUMNS' },
    loan: loanTerms(loan),
    fees: [],
    slabs: [],
    sponsored: false,
    dataSource: null,
    lastVerifiedAt: null,
    ...o,
  };
};

const profile = (o: Partial<Profile> = {}): Profile =>
  profileSchema.parse({
    categoryKey: 'personal_loan',
    amountMinor: rs(500_000),
    tenureMonths: 36,
    dob: '1990-05-10',
    pincode: '560001',
    city: 'Bengaluru',
    employmentType: 'SALARIED',
    netMonthlyIncomeMinor: rs(80_000),
    workExperienceMonths: 48,
    ...o,
  });

const rule = (r: Omit<EligibilityRule, 'schemaVersion'>): EligibilityRule => ({
  schemaVersion: 1,
  ...r,
});

describe('money maths (integers)', () => {
  it('matches the textbook EMI (10 lakh, 10.5%, 60 months)', () => {
    // closed form in double precision: 21,493.9004 (paise-exact answer 21,493.90)
    expect(emiMinor(rs(1_000_000), 1050, 60)).toBe(2_149_390);
  });
  it('zero rate divides evenly and flat rate charges interest on the original principal', () => {
    expect(emiMinor(rs(120_000), 0, 12)).toBe(rs(10_000));
    // 1,00,000 at 12% flat for 12 months: interest 12,000 -> 9,333.33
    expect(flatEmiMinor(rs(100_000), 1200, 12)).toBe(933_333);
  });
  it('principalForEmi is the inverse of emi (never overshoots the affordable EMI)', () => {
    for (const [p, r, n] of [
      [rs(500_000), 1200, 36],
      [rs(7_500_000), 850, 240],
      [rs(60_000), 2400, 12],
    ] as const) {
      const e = emiMinor(p, r, n);
      const back = principalForEmi(e, r, n);
      expect(emiMinor(back, r, n)).toBeLessThanOrEqual(e);
      expect(Math.abs(back - p)).toBeLessThan(rs(1));
    }
  });
  it('APR equals the rate with no fees and exceeds it with fees', () => {
    const P = rs(500_000);
    const emi = emiMinor(P, 1200, 36);
    expect(aprBps(P, 0, emi, 36)).toBe(1200);
    const withFees = aprBps(P, rs(10_000), emi, 36);
    expect(withFees).toBeGreaterThan(1200);
    expect(withFees).toBeLessThan(1800);
  });
  it('fee: percent with min/max clamp and flat', () => {
    const f = {
      kind: 'PROCESSING',
      label: 'pf',
      flatMinor: null,
      percentBps: 200,
      minMinor: rs(1000),
      maxMinor: rs(5000),
      gstApplicable: true,
      platformFee: false,
    };
    expect(feeAmount(f, rs(100_000))).toBe(rs(2000));
    expect(feeAmount(f, rs(10_000))).toBe(rs(1000)); // min
    expect(feeAmount(f, rs(10_000_000))).toBe(rs(5000)); // max
    expect(feeAmount({ ...f, percentBps: null, flatMinor: rs(999) }, rs(1))).toBe(rs(1000)); // flat clamped to min
  });
});

describe('formatting and reference data', () => {
  it('formats rupees with Indian grouping', () => {
    expect(formatInr(rs(25_000))).toBe('₹25,000');
    expect(formatInr(rs(1_25_000))).toBe('₹1,25,000');
    expect(formatInr(rs(12_34_56_789))).toBe('₹12,34,56,789');
    expect(formatInr(rs(999))).toBe('₹999');
  });
  it('age in months handles birthdays', () => {
    expect(ageInMonths('1990-11-07', NOW)).toBe(36 * 12);
    expect(ageInMonths('1990-11-08', NOW)).toBe(36 * 12 - 1);
  });
  it('city tier from pincode first, then city name, else T3', () => {
    expect(cityTierOf('560001')).toBe('T1');
    expect(cityTierOf('302001', 'Jaipur')).toBe('T2');
    expect(cityTierOf('854301', 'Purnia')).toBe('T3');
  });
  it('score bands and band floors', () => {
    expect(scoreBandOf(760)).toBe('750-900');
    expect(scoreBandOf(549)).toBe('300-549');
    expect(bandFloor('700-749')).toBe(700);
    expect(bandFloor('750+')).toBe(750);
    expect(bandFloor('good')).toBe(700);
    expect(bandFloor('mystery')).toBeUndefined();
    expect(bandFloor(null)).toBeUndefined();
  });
  it('profile schema rejects unknown keys (PAN can never be smuggled in) and bad pincodes', () => {
    expect(() => profileSchema.parse({ ...profile(), pan: 'ABCDE1234F' })).toThrow();
    expect(profileSchema.safeParse({ ...profile(), pincode: '12345' }).success).toBe(false);
    expect(profileSchema.safeParse({ ...profile(), pincode: '012345' }).success).toBe(false);
  });
});

describe('rule document', () => {
  it('rejects typos, inverted ranges and wrong versions', () => {
    expect(parseRule({ schemaVersion: 1, incomee: {} }).ok).toBe(false);
    expect(parseRule({ schemaVersion: 2 }).ok).toBe(false);
    const r = parseRule({ schemaVersion: 1, age: { min: 60, max: 30 } });
    expect(r.ok).toBe(false);
    expect(parseRule({ schemaVersion: 1 }).ok).toBe(true);
  });
  it('exposes a JSON schema', () => {
    expect(JSON.stringify(ruleJsonSchema())).toContain('maxAtMaturity');
  });
  it('column-derived rules ignore null/empty columns and unknown employment words', () => {
    expect(ruleFromColumns(null)).toEqual({ schemaVersion: 1 });
    expect(ruleFromColumns(loanTerms())).toEqual({
      schemaVersion: 1,
      loan: {
        minAmountMinor: rs(50_000),
        maxAmountMinor: rs(2_500_000),
        minTenureMonths: 12,
        maxTenureMonths: 60,
      },
    });
    const r = ruleFromColumns(
      loanTerms({
        employmentTypes: ['SALARIED', 'ASTRONAUT'],
        minAge: 21,
        minMonthlyIncomeMinor: rs(25_000),
      }),
    );
    expect(r.employment?.types).toEqual(['SALARIED']);
    expect(r.age?.min).toBe(21);
    expect(r.income?.minMonthlyNetMinor).toBe(rs(25_000));
    expect(parseRule(r).ok).toBe(true);
  });
  it('diffs leaf by leaf', () => {
    const d = diffRules(
      rule({ age: { min: 21, max: 60 }, income: { minMonthlyNetMinor: 1 } }),
      rule({ age: { min: 23, max: 60 }, location: { cityTiers: ['T1'] } }),
    );
    expect(d).toEqual([
      { path: 'age.min', change: 'changed', before: 21, after: 23 },
      { path: 'income.minMonthlyNetMinor', change: 'removed', before: 1 },
      { path: 'location.cityTiers', change: 'added', after: ['T1'] },
    ]);
  });
});

describe('rule checks and reasons', () => {
  const run = (r: Omit<EligibilityRule, 'schemaVersion'>, p: Partial<Profile> = {}) => {
    const prof = profile(p);
    return ruleChecks(rule(r), {
      profile: prof,
      derived: derive(prof, NOW),
      requested: prof.amountMinor,
    });
  };
  const status = (rs_: ReturnType<typeof run>, code: string) =>
    rs_.find((x) => x.code === code)?.status;

  it('income below the city-tier minimum fails with a human reason', () => {
    const out = run({ income: { byCityTierMinor: { T1: rs(90_000), T3: rs(15_000) } } });
    const r = out.find((x) => x.code === 'INCOME_MIN')!;
    expect(r.status).toBe('fail');
    expect(r.message).toContain('Income below ₹90,000 for this city tier');
    expect(
      status(
        run(
          { income: { byCityTierMinor: { T1: rs(90_000) } } },
          { pincode: '854301', city: 'Purnia' },
        ),
        'INCOME_MIN',
      ),
    ).toBeUndefined();
  });
  it('near miss gives a soft result, missing data gives unknown, not a failure', () => {
    expect(
      status(run({ income: { minMonthlyNetMinor: rs(82_000), nearMissBps: 500 } }), 'INCOME_MIN'),
    ).toBe('near');
    expect(
      status(
        run({ income: { minMonthlyNetMinor: rs(50_000) } }, { netMonthlyIncomeMinor: undefined }),
        'INCOME_MIN',
      ),
    ).toBe('unknown');
    expect(status(run({ credit: { minScore: 700 } }), 'CREDIT_SCORE')).toBe('unknown');
    expect(status(run({ credit: { minScore: 700, required: true } }), 'CREDIT_SCORE')).toBe('fail');
    expect(status(run({ credit: { minScore: 700 } }, { creditScore: 720 }), 'CREDIT_SCORE')).toBe(
      'pass',
    );
    expect(
      status(run({ credit: { minScoreBand: '750+' } }, { creditScore: 720 }), 'CREDIT_SCORE'),
    ).toBe('fail');
  });
  it('age, employment, experience, vintage, location and segments', () => {
    expect(status(run({ age: { min: 40 } }), 'AGE_MIN')).toBe('fail');
    expect(status(run({ age: { max: 30 } }), 'AGE_MAX')).toBe('fail');
    expect(status(run({ employment: { types: ['SELF_EMPLOYED'] } }), 'EMPLOYMENT_TYPE')).toBe(
      'fail',
    );
    expect(
      status(
        run(
          { employment: { types: ['SELF_EMPLOYED'] } },
          { employmentType: 'SELF_EMPLOYED_BUSINESS' },
        ),
        'EMPLOYMENT_TYPE',
      ),
    ).toBe('pass');
    expect(status(run({ employment: { minWorkExperienceMonths: 60 } }), 'WORK_EXPERIENCE')).toBe(
      'fail',
    );
    expect(
      status(
        run(
          { employment: { minBusinessVintageMonths: 24 } },
          { employmentType: 'SELF_EMPLOYED_BUSINESS' },
        ),
        'BUSINESS_VINTAGE',
      ),
    ).toBe('unknown');
    expect(
      status(
        run({ employment: { employerCategories: ['GOVT', 'MNC'] } }, { employerCategory: 'MNC' }),
        'EMPLOYER_CATEGORY',
      ),
    ).toBe('pass');
    expect(status(run({ location: { cityTiers: ['T2'] } }), 'CITY_TIER')).toBe('fail');
    expect(status(run({ location: { states: ['KARNATAKA'] } }), 'STATE')).toBe('pass');
    expect(
      status(run({ location: { states: ['KARNATAKA'] } }, { pincode: '854301' }), 'STATE'),
    ).toBe('unknown');
    expect(
      status(run({ location: { excludedPincodePrefixes: ['5600'] } }), 'PINCODE_EXCLUDED'),
    ).toBe('fail');
    expect(status(run({ location: { cities: ['mumbai'] } }), 'CITY')).toBe('fail');
    expect(status(run({ segments: { requireAny: ['WOMEN'] } }), 'SEGMENT')).toBe('fail');
    expect(
      status(run({ segments: { requireAny: ['WOMEN'] } }, { gender: 'FEMALE' }), 'SEGMENT'),
    ).toBe('pass');
    expect(
      status(
        run({ segments: { exclude: ['GOVT_EMPLOYEE'] } }, { employerCategory: 'GOVT' }),
        'SEGMENT_EXCLUDED',
      ),
    ).toBe('fail');
  });
  it('an empty rule is silent; verdict derivation', () => {
    expect(run({})).toEqual([]);
    expect(verdictOf([])).toBe('ELIGIBLE');
  });
});

describe('assessment and offer calculation', () => {
  const p = profile();
  const d = derive(p, NOW);

  it('eligible with a rule-free product: indicative amount, EMI, APR, total cost', () => {
    const a = assess(product(rule({})), p, d, CFG);
    expect(a.verdict).toBe('ELIGIBLE');
    const c = a.calc!;
    expect(c.amount.indicativeMinor).toBe(rs(500_000));
    expect(c.amount.limitedBy).toBe('REQUESTED');
    expect(c.rate).toMatchObject({ bps: 1050, label: 'STARTING_AT' });
    expect(c.emiMinor).toBe(emiMinor(rs(500_000), 1050, 36));
    expect(c.fees.basis).toBe('PRODUCT_COLUMNS');
    expect(c.aprBps!).toBeGreaterThan(1050);
    expect(c.totalPayableMinor).toBe(
      rs(500_000) + c.totalInterestMinor! + c.fees.upfrontMinor + c.fees.gstMinor,
    );
  });
  it('FOIR caps the amount and downgrades to MAYBE with an explanation; EMI stays within the ceiling', () => {
    const poor = profile({
      netMonthlyIncomeMinor: rs(30_000),
      existingEmiMinor: rs(5_000),
      amountMinor: rs(1_000_000),
    });
    const a = assess(product(rule({})), poor, derive(poor, NOW), CFG);
    expect(a.verdict).toBe('MAYBE');
    const cap = a.reasons.find((r) => r.code === 'AMOUNT_CAP')!;
    expect(cap.message).toContain('50% of income');
    expect(a.calc!.amount.limitedBy).toBe('INCOME');
    expect(a.calc!.amount.indicativeMinor!).toBeLessThan(rs(1_000_000));
    // emi(existing + new) <= 50% of income
    expect(a.calc!.emiMinor! + rs(5_000)).toBeLessThanOrEqual(rs(15_000));
  });
  it('existing EMIs above the ceiling => not eligible', () => {
    const p2 = profile({ netMonthlyIncomeMinor: rs(30_000), existingEmiMinor: rs(16_000) });
    const a = assess(product(rule({})), p2, derive(p2, NOW), CFG);
    expect(a.verdict).toBe('NOT_ELIGIBLE');
    expect(a.reasons.find((r) => r.code === 'OBLIGATIONS')!.message).toContain('Existing EMIs');
  });
  it('rule can raise or lower the FOIR ceiling', () => {
    const p2 = profile({
      netMonthlyIncomeMinor: rs(30_000),
      existingEmiMinor: rs(10_000),
      amountMinor: rs(300_000),
    });
    const strict = assess(
      product(rule({ obligations: { foirBps: 4000 } })),
      p2,
      derive(p2, NOW),
      CFG,
    );
    const loose = assess(
      product(rule({ obligations: { foirBps: 7000 } })),
      p2,
      derive(p2, NOW),
      CFG,
    );
    expect(strict.calc!.amount.maxMinor!).toBeLessThan(loose.calc!.amount.maxMinor!);
  });
  it('requested below lender minimum is not eligible; above product maximum is capped (maybe)', () => {
    expect(assess(product(rule({})), profile({ amountMinor: rs(10_000) }), d, CFG).verdict).toBe(
      'NOT_ELIGIBLE',
    );
    const big = profile({ amountMinor: rs(9_000_000), netMonthlyIncomeMinor: rs(900_000) });
    const a = assess(product(rule({})), big, derive(big, NOW), CFG);
    expect(a.verdict).toBe('MAYBE');
    expect(a.calc!.amount.indicativeMinor).toBe(rs(2_500_000));
    expect(a.calc!.amount.limitedBy).toBe('PRODUCT_MAX');
  });
  it('age at maturity shortens tenure and fails when even the minimum tenure is too long', () => {
    const old = profile({ dob: '1968-01-01', tenureMonths: 60 }); // 58y
    const a = assess(product(rule({ age: { maxAtMaturity: 60 } })), old, derive(old, NOW), CFG);
    expect(a.verdict).not.toBe('NOT_ELIGIBLE');
    expect(a.calc!.tenureMonths).toBeLessThanOrEqual(12 * 2 - 10);
    const older = profile({ dob: '1966-01-01' }); // 60y 10m
    expect(
      assess(product(rule({ age: { maxAtMaturity: 60 } })), older, derive(older, NOW), CFG).verdict,
    ).toBe('NOT_ELIGIBLE');
  });
  it('LTV caps home loans by property value', () => {
    const home = profile({
      categoryKey: 'home_loan',
      amountMinor: rs(9_000_000),
      propertyValueMinor: rs(10_000_000),
      netMonthlyIncomeMinor: rs(500_000),
      tenureMonths: 240,
    });
    const a = assess(
      product(
        rule({ property: { maxLtvBps: 7500 } }),
        {},
        {
          minAmountMinor: rs(500_000),
          maxAmountMinor: rs(100_000_000),
          maxTenureMonths: 360,
          minTenureMonths: 60,
        },
      ),
      home,
      derive(home, NOW),
      CFG,
    );
    expect(a.calc!.amount.maxMinor).toBe(rs(7_500_000));
    expect(a.calc!.amount.limitedBy).toBe('COLLATERAL');
    expect(a.verdict).toBe('MAYBE');
  });
  it('slab selection: most specific wins, then lowest rate; dimensions the applicant did not give do not match', () => {
    const slab = (o: Partial<PricingSlab>): PricingSlab => ({
      id: 's' + seq++,
      minScore: null,
      maxScore: null,
      minIncomeMinor: null,
      employerCategory: null,
      minLtvBps: null,
      maxLtvBps: null,
      minAmountMinor: null,
      maxAmountMinor: null,
      minTenureMonths: null,
      maxTenureMonths: null,
      rateBps: 1500,
      feeBps: null,
      ...o,
    });
    const generic = slab({ rateBps: 1400 });
    const byScore = slab({ minScore: 750, rateBps: 1100 });
    const q = { income: rs(80_000), tenure: 36, amount: rs(500_000) };
    expect(pickSlab([generic, byScore], q)?.id).toBe(generic.id); // no score given
    expect(pickSlab([generic, byScore], { ...q, score: 780 })?.id).toBe(byScore.id);
    expect(pickSlab([generic, byScore], { ...q, score: 700 })?.id).toBe(generic.id);
    expect(
      pickSlab([slab({ employerCategory: 'GOVT' })], { ...q, employerCategory: 'govt' }),
    ).not.toBeNull();
    expect(pickSlab([], q)).toBeNull();
    const withSlab = product(rule({}), {
      slabs: [slab({ minAmountMinor: rs(100_000), maxAmountMinor: rs(1_000_000), rateBps: 1175 })],
    });
    const a = assess(withSlab, p, d, CFG);
    expect(a.calc!.rate).toMatchObject({ bps: 1175, label: 'ESTIMATED' });
  });
  it('fee rows replace product columns, GST applies, platform fee is disclosed separately', () => {
    const prod = product(rule({}), {
      fees: [
        {
          kind: 'PROCESSING',
          label: 'Processing',
          flatMinor: null,
          percentBps: 100,
          minMinor: null,
          maxMinor: null,
          gstApplicable: true,
          platformFee: false,
        },
        {
          kind: 'OTHER',
          label: 'Platform fee',
          flatMinor: rs(499),
          percentBps: null,
          minMinor: null,
          maxMinor: null,
          gstApplicable: true,
          platformFee: true,
        },
        {
          kind: 'PREPAYMENT',
          label: 'Prepayment',
          flatMinor: null,
          percentBps: 400,
          minMinor: null,
          maxMinor: null,
          gstApplicable: false,
          platformFee: false,
        },
      ],
    });
    const c = assess(prod, p, d, CFG).calc!;
    expect(c.fees.basis).toBe('FEE_ROWS');
    expect(c.fees.lines.map((l) => l.kind)).toEqual(['PROCESSING', 'OTHER']); // prepayment is conditional, not upfront
    expect(c.fees.upfrontMinor).toBe(rs(5_000) + rs(499));
    expect(c.fees.gstMinor).toBe(Math.round((rs(5_000) + rs(499)) * 0.18));
    expect(c.fees.platformMinor).toBe(rs(499) + Math.round(rs(499) * 0.18));
  });
  it('tolerates a product with no loan details (nothing is computed, nothing throws)', () => {
    const a = assess(product(rule({}), { loan: null }), p, d, CFG);
    expect(a.verdict).toBe('ELIGIBLE');
    expect(a.calc).toBeNull();
  });
  it('affordability warns above 40% / 50% of income', () => {
    const tight = profile({
      netMonthlyIncomeMinor: rs(60_000),
      existingEmiMinor: rs(10_000),
      amountMinor: rs(800_000),
      tenureMonths: 24,
    });
    const a = assess(
      product(rule({ obligations: { foirBps: 9000 } })),
      tight,
      derive(tight, NOW),
      CFG,
    );
    expect(['WATCH', 'HIGH']).toContain(a.calc!.affordability.level);
    expect(a.calc!.affordability.warning).toContain('net monthly income');
    expect(assess(product(rule({})), p, d, CFG).calc!.affordability.level).toBe('COMFORTABLE');
  });
  it('self-employed uses profit/12 as income when no monthly figure is given', () => {
    const se = profile({
      employmentType: 'SELF_EMPLOYED_BUSINESS',
      netMonthlyIncomeMinor: undefined,
      annualNetProfitMinor: rs(1_200_000),
    });
    expect(derive(se, NOW).monthlyIncomeMinor).toBe(rs(100_000));
  });
});

describe('ranking, sponsorship and replay', () => {
  const p = profile();
  const mk = (rateBps: number, o: Partial<ProductInput> = {}, loan: Partial<LoanTerms> = {}) =>
    product(rule({}), o, { minRateBps: rateBps, ...loan });

  it('lower rate ranks higher, ineligible products are listed last and unranked', () => {
    const cheap = mk(1000);
    const dear = mk(2000);
    const no = product(rule({ age: { min: 50 } }));
    const out = evaluateAll([dear, no, cheap], p, CFG, NOW);
    expect(out.map((a) => a.product.productId)).toEqual([
      cheap.productId,
      dear.productId,
      no.productId,
    ]);
    expect(out.map((a) => a.rank)).toEqual([1, 2, null]);
    expect(out[2]!.verdict).toBe('NOT_ELIGIBLE');
    expect(out[2]!.score).toBe(0);
    expect(out[0]!.score).toBeGreaterThan(out[1]!.score);
  });
  it('sponsored products get a labelled separate slot but never change verdicts or the organic order', () => {
    const a = mk(1000);
    const b = mk(1400);
    const spons = mk(2200, { sponsored: true });
    const without = evaluateAll([a, b, { ...spons, sponsored: false }], p, CFG, NOW);
    const withS = evaluateAll([a, b, spons], p, CFG, NOW);
    expect(withS[0]!.placement).toBe('SPONSORED_SLOT');
    expect(withS[0]!.rank).toBeNull();
    expect(withS.filter((x) => x.placement === 'ORGANIC').map((x) => x.product.productId)).toEqual([
      a.productId,
      b.productId,
    ]);
    // sponsorship does not change its own score or verdict
    expect(withS[0]!.score).toBe(
      without.find((x) => x.product.productId === spons.productId)!.score,
    );
    expect(withS.map((x) => x.verdict).sort()).toEqual(without.map((x) => x.verdict).sort());
  });
  it('an ineligible sponsored product never reaches the slot', () => {
    const bad = product(rule({ age: { min: 70 } }), { sponsored: true });
    const out = evaluateAll([bad, mk(1200)], p, CFG, NOW);
    expect(out.find((x) => x.product.productId === bad.productId)).toMatchObject({
      verdict: 'NOT_ELIGIBLE',
      placement: 'NOT_ELIGIBLE',
      rank: null,
    });
    expect(out.some((x) => x.placement === 'SPONSORED_SLOT')).toBe(false);
  });
  it('sponsored slots are capped by configuration (0 disables the slot)', () => {
    const s1 = mk(1500, { sponsored: true });
    const s2 = mk(1600, { sponsored: true });
    expect(
      evaluateAll([s1, s2], p, { ...CFG, sponsoredSlots: 0 }, NOW).every(
        (x) => x.placement === 'ORGANIC',
      ),
    ).toBe(true);
    expect(
      evaluateAll([s1, s2], p, { ...CFG, sponsoredSlots: 2 }, NOW).filter(
        (x) => x.placement === 'SPONSORED_SLOT',
      ),
    ).toHaveLength(2);
  });
  it('weights change the order transparently', () => {
    const fast = mk(1800, {}, { instant: true, disbursalHours: 1 });
    const cheap = mk(1000, {}, { disbursalHours: 200 });
    const byRate = evaluateAll(
      [fast, cheap],
      p,
      { ...CFG, weights: { fit: 0, rate: 100, cost: 0, speed: 0, features: 0 } },
      NOW,
    );
    const bySpeed = evaluateAll(
      [fast, cheap],
      p,
      { ...CFG, weights: { fit: 0, rate: 0, cost: 0, speed: 100, features: 0 } },
      NOW,
    );
    expect(byRate[0]!.product.productId).toBe(cheap.productId);
    expect(bySpeed[0]!.product.productId).toBe(fast.productId);
  });
  it('is deterministic and independent of input order (replay)', () => {
    const prods = [
      mk(1500),
      mk(1100),
      mk(1900, { sponsored: true }),
      product(rule({ income: { minMonthlyNetMinor: rs(500_000) } })),
    ];
    const a = evaluateAll(prods, p, CFG, NOW);
    const b = evaluateAll([...prods].reverse(), p, CFG, NOW);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(evaluateAll(prods, p, CFG, NOW))).toBe(JSON.stringify(a));
  });
});

// ───────── property-style tests (seeded PRNG, no extra dependency) ─────────
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const int = (r: () => number, lo: number, hi: number): number =>
  lo + Math.floor(r() * (hi - lo + 1));

describe('properties (500 random cases each)', () => {
  const RUNS = 500;
  const randomRule = (r: () => number): EligibilityRule => {
    const o: EligibilityRule = { schemaVersion: 1 };
    if (r() < 0.7)
      o.age = {
        min: int(r, 18, 30),
        max: int(r, 45, 70),
        ...(r() < 0.5 ? { maxAtMaturity: int(r, 60, 75) } : {}),
      };
    if (r() < 0.7) o.income = { minMonthlyNetMinor: rs(int(r, 10, 100) * 1000) };
    if (r() < 0.4)
      o.employment = {
        minWorkExperienceMonths: int(r, 0, 60),
        types: r() < 0.5 ? ['SALARIED'] : undefined,
      };
    if (r() < 0.3) o.credit = { minScore: int(r, 600, 800) };
    if (r() < 0.3) o.location = { cityTiers: r() < 0.5 ? ['T1', 'T2'] : ['T1', 'T2', 'T3'] };
    if (r() < 0.5) o.obligations = { foirBps: int(r, 3000, 7000) };
    return o;
  };
  const randomProfile = (r: () => number): Profile =>
    profile({
      dob: `${int(r, 1955, 2004)}-0${int(r, 1, 9)}-1${int(r, 0, 9)}`,
      netMonthlyIncomeMinor: rs(int(r, 8, 400) * 1000),
      existingEmiMinor: rs(int(r, 0, 40) * 1000),
      amountMinor: rs(int(r, 5, 300) * 10_000),
      tenureMonths: int(r, 6, 84),
      workExperienceMonths: int(r, 0, 240),
      creditScore: r() < 0.5 ? int(r, 300, 900) : undefined,
      pincode: ['560001', '302001', '854301'][int(r, 0, 2)]!,
      city: undefined,
    });

  it('never throws and always returns a consistent verdict/reasons pair', () => {
    const r = prng(1);
    for (let i = 0; i < RUNS; i++) {
      const prod = product(randomRule(r));
      const pr = randomProfile(r);
      const a = assess(prod, pr, derive(pr, NOW), CFG);
      expect(a.verdict).toBe(verdictOf(a.reasons));
      for (const x of a.reasons) {
        expect(x.passed).toBe(x.status === 'pass');
        expect(x.message.length).toBeGreaterThan(5);
      }
      if (a.calc) {
        expect(Number.isSafeInteger(a.calc.emiMinor ?? 0)).toBe(true);
        if (a.calc.amount.indicativeMinor !== null && a.calc.amount.maxMinor !== null)
          expect(a.calc.amount.indicativeMinor).toBeLessThanOrEqual(a.calc.amount.maxMinor);
      }
    }
  });
  it('monotonic in income: more income never makes a verdict worse', () => {
    const order = { NOT_ELIGIBLE: 0, MAYBE: 1, ELIGIBLE: 2 } as const;
    const r = prng(2);
    for (let i = 0; i < RUNS; i++) {
      const prod = product(randomRule(r));
      const pr = randomProfile(r);
      const richer = {
        ...pr,
        netMonthlyIncomeMinor: (pr.netMonthlyIncomeMinor ?? 0) + rs(int(r, 1, 200) * 1000),
      };
      const lo = assess(prod, pr, derive(pr, NOW), CFG).verdict;
      const hi = assess(prod, richer, derive(richer, NOW), CFG).verdict;
      expect(order[hi]).toBeGreaterThanOrEqual(order[lo]);
    }
  });
  it('monotonic in existing EMIs: more obligations never improve the verdict', () => {
    const order = { NOT_ELIGIBLE: 0, MAYBE: 1, ELIGIBLE: 2 } as const;
    const r = prng(3);
    for (let i = 0; i < RUNS; i++) {
      const prod = product(randomRule(r));
      const pr = randomProfile(r);
      const worse = { ...pr, existingEmiMinor: pr.existingEmiMinor + rs(int(r, 1, 30) * 1000) };
      expect(order[assess(prod, worse, derive(worse, NOW), CFG).verdict]).toBeLessThanOrEqual(
        order[assess(prod, pr, derive(pr, NOW), CFG).verdict],
      );
    }
  });
  it('the EMI at the indicative amount never breaks the FOIR ceiling when limited by income', () => {
    const r = prng(4);
    for (let i = 0; i < RUNS; i++) {
      const prod = product(rule({}));
      const pr = randomProfile(r);
      const d = derive(pr, NOW);
      const a = assess(prod, pr, d, CFG);
      if (a.calc?.amount.limitedBy === 'INCOME' && a.calc.emiMinor !== null) {
        const ceiling = Math.floor((d.monthlyIncomeMinor! * DEFAULT_FOIR_BPS) / 10_000);
        expect(a.calc.emiMinor + pr.existingEmiMinor).toBeLessThanOrEqual(ceiling + 1);
      }
    }
  });
  it('sponsorship never changes any verdict, score or organic order', () => {
    const r = prng(5);
    for (let i = 0; i < 120; i++) {
      const prods = Array.from({ length: int(r, 2, 8) }, () =>
        product(randomRule(r), {}, { minRateBps: int(r, 800, 2400) }),
      );
      const pr = randomProfile(r);
      const plain = evaluateAll(prods, pr, CFG, NOW);
      const flagged = evaluateAll(
        prods.map((x) => ({ ...x, sponsored: r() < 0.5 })),
        pr,
        CFG,
        NOW,
      );
      const key = (a: ReturnType<typeof evaluateAll>) =>
        Object.fromEntries(a.map((x) => [x.product.productId, [x.verdict, x.score]]));
      expect(key(flagged)).toEqual(key(plain));
      for (const x of flagged)
        if (x.verdict === 'NOT_ELIGIBLE') expect(x.placement).toBe('NOT_ELIGIBLE');
    }
  });
  it('permutation invariance of the ranked output', () => {
    const r = prng(6);
    for (let i = 0; i < 100; i++) {
      const prods = Array.from({ length: int(r, 2, 8) }, () =>
        product(randomRule(r), {}, { minRateBps: int(r, 800, 2400) }),
      );
      const pr = randomProfile(r);
      const shuffled = [...prods].sort(() => r() - 0.5);
      expect(JSON.stringify(evaluateAll(shuffled, pr, CFG, NOW))).toBe(
        JSON.stringify(evaluateAll(prods, pr, CFG, NOW)),
      );
    }
  });
});
