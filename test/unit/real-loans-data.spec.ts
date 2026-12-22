import { loadRealLoans } from '../../scripts/real-loans/seed';

/**
 * Guards the researched real-lender catalogue (scripts/real-loans/data): every file must parse, pass the same
 * validation the seeder applies, and carry an official https source for its figures.
 */
describe('real-lender loan data files', () => {
  const { items, errors } = loadRealLoans();

  it('has no validation errors', () => {
    expect(errors).toEqual([]);
  });

  it('holds 50 products with unique slugs', () => {
    expect(items).toHaveLength(50);
    expect(new Set(items.map((d) => d.slug)).size).toBe(items.length);
  });

  it('backs every published rate with a source', () => {
    for (const d of items) {
      if (d.rateMin == null) continue;
      expect({
        slug: d.slug,
        sourced: d.sources.some((s) => s.field === 'rateMin' && /^https:\/\//.test(s.url)),
      }).toEqual({
        slug: d.slug,
        sourced: true,
      });
    }
  });

  it('keeps each lender block consistent across its products', () => {
    const byKey = new Map<string, string>();
    for (const d of items) {
      const sig = `${d.lender.displayName}|${d.lender.legalName}|${d.lender.kind}`;
      const prev = byKey.get(d.lender.key);
      if (prev) expect({ key: d.lender.key, sig }).toEqual({ key: d.lender.key, sig: prev });
      else byKey.set(d.lender.key, sig);
    }
  });
});
