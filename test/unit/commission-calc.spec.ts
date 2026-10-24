import { compute, RuleLite, selectRule, specificity } from '../../src/modules/commissions/calc';

const base: RuleLite = {
  id: '00000000-0000-4000-8000-000000000001',
  model: 'FIXED',
  trigger: 'PARTNER_CONFIRMED',
  categoryId: null,
  productId: null,
  campaignId: null,
  publisherId: null,
  fixedMinor: 50_000n,
  percentBps: null,
  tiers: [],
  maxPerConversionMinor: null,
  currency: 'INR',
  priority: 100,
  effectiveFrom: new Date('2026-01-01'),
  effectiveTo: null,
  active: true,
  createdAt: new Date('2026-01-01'),
};
const r = (o: Partial<RuleLite>): RuleLite => ({ ...base, ...o });
const ctx = {
  type: 'PARTNER_CONFIRMED' as const,
  categoryId: 'cat',
  productId: 'prd',
  campaignId: 'cmp',
  publisherId: 'pub',
  at: new Date('2026-06-01'),
};

describe('commission rule selection', () => {
  it('prefers the most specific scope, then priority, then newest', () => {
    const global = r({ id: 'a', fixedMinor: 1n });
    const category = r({ id: 'b', categoryId: 'cat' });
    const campaign = r({ id: 'c', campaignId: 'cmp' });
    const publisher = r({ id: 'd', publisherId: 'pub' });
    const both = r({ id: 'e', campaignId: 'cmp', publisherId: 'pub' });
    expect([global, category, campaign, publisher, both].map(specificity)).toEqual([0, 1, 4, 3, 7]);
    expect(selectRule([global, category, campaign, publisher], ctx)!.id).toBe('c');
    expect(selectRule([global, category, campaign, publisher, both], ctx)!.id).toBe('e');
    expect(
      selectRule([r({ id: 'p1', priority: 50 }), r({ id: 'p2', priority: 10 })], ctx)!.id,
    ).toBe('p2');
    expect(
      selectRule([r({ id: 'old' }), r({ id: 'new', effectiveFrom: new Date('2026-05-01') })], ctx)!
        .id,
    ).toBe('new');
  });

  it('uses the agreement in force at the event time, ignoring inactive / other-scope / other-trigger rules', () => {
    const rules = [
      r({ id: 'ended', effectiveTo: new Date('2026-03-01') }),
      r({ id: 'future', effectiveFrom: new Date('2026-09-01') }),
      r({ id: 'inactive', active: false }),
      r({ id: 'other-campaign', campaignId: 'zzz' }),
      r({ id: 'other-trigger', trigger: 'LEAD' }),
    ];
    expect(selectRule(rules, ctx)).toBeNull();
    expect(selectRule(rules, { ...ctx, at: new Date('2026-02-01') })!.id).toBe('ended'); // historical conversion keeps its historical rule
  });
});

describe('commission calculation', () => {
  it('fixed', () => {
    expect(compute(r({ fixedMinor: 123_456n }), { basisMinor: null, monthCount: 1 })).toMatchObject(
      { ok: true, amountMinor: 123_456n },
    );
  });

  it('percent rounds half-up to the paisa and never assumes a missing basis', () => {
    const rule = r({ model: 'PERCENT', fixedMinor: null, percentBps: 125 });
    expect(compute(rule, { basisMinor: 100_000_000n, monthCount: 1 })).toMatchObject({
      ok: true,
      amountMinor: 1_250_000n,
    });
    expect(compute(rule, { basisMinor: 10_001n, monthCount: 1 })).toMatchObject({
      amountMinor: 125n,
    }); // 125.0125 -> 125
    expect(compute(rule, { basisMinor: 10_040n, monthCount: 1 })).toMatchObject({
      amountMinor: 126n,
    }); // 125.5 -> 126
    expect(compute(rule, { basisMinor: null, monthCount: 1 })).toEqual({
      ok: false,
      reason: 'BASIS_MISSING',
    });
  });

  it('hybrid = fixed + percent; cap applies last', () => {
    const rule = r({ model: 'HYBRID', fixedMinor: 100_000n, percentBps: 100 });
    expect(compute(rule, { basisMinor: 50_000_000n, monthCount: 1 })).toMatchObject({
      amountMinor: 600_000n,
    });
    expect(
      compute(
        { ...rule, maxPerConversionMinor: 300_000n },
        { basisMinor: 50_000_000n, monthCount: 1 },
      ),
    ).toMatchObject({ amountMinor: 300_000n });
  });

  it('tiered picks the highest tier reached this month', () => {
    const rule = r({
      model: 'TIERED',
      fixedMinor: null,
      tiers: [
        { minCount: 1, fixedMinor: 10_000 },
        { minCount: 10, fixedMinor: 15_000 },
        { minCount: 25, fixedMinor: 20_000 },
      ],
    });
    expect(compute(rule, { basisMinor: null, monthCount: 1 })).toMatchObject({
      amountMinor: 10_000n,
    });
    expect(compute(rule, { basisMinor: null, monthCount: 10 })).toMatchObject({
      amountMinor: 15_000n,
    });
    expect(compute(rule, { basisMinor: null, monthCount: 99 })).toMatchObject({
      amountMinor: 20_000n,
    });
    expect(compute(r({ model: 'TIERED', tiers: [] }), { basisMinor: null, monthCount: 1 })).toEqual(
      { ok: false, reason: 'RULE_INVALID' },
    );
  });
});
