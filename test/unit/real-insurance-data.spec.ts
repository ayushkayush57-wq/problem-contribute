import { loadRealInsurance } from '../../scripts/real-insurance/seed';

describe('real insurance catalogue data (scripts/real-insurance/data)', () => {
  const { items, errors } = loadRealInsurance();

  it('every file passes the seeder validation', () => {
    expect(errors).toEqual([]);
  });

  it('holds 50 plans with unique slugs across all nine insurance categories', () => {
    expect(items).toHaveLength(50);
    expect(new Set(items.map((d) => d.slug)).size).toBe(50);
    expect(new Set(items.map((d) => d.category)).size).toBe(9);
  });

  it('every plan has a UIN, exclusions and an official https source', () => {
    for (const d of items) {
      expect(d.uin).toBeTruthy();
      expect(d.exclusions?.length).toBeGreaterThan(0);
      expect(d.sources.some((s) => s.url.startsWith('https://'))).toBe(true);
    }
  });

  it('keeps one consistent insurer profile per insurer key', () => {
    const seen = new Map<string, string>();
    for (const d of items) {
      const sig = `${d.insurer.displayName}|${d.insurer.legalName}|${d.insurer.kind}`;
      expect(seen.get(d.insurer.key) ?? sig).toBe(sig);
      seen.set(d.insurer.key, sig);
    }
  });
});
