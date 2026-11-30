import { Injectable } from '@nestjs/common';
import { TtlCache } from '../../common/utils/ttl-cache';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { renderMarkdown } from '../cms/content.service';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { CatalogQueries } from '../products/catalog.public';

export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Calculator URL slugs (keep in sync with web/src/features/journeys/calc/defs.ts; the e2e sitemap test pins them). */
export const CALCULATOR_SLUGS = [
  'emi',
  'repayment-schedule',
  'affordability',
  'balance-transfer',
  'term-cover',
  'prepayment',
  'foreclosure',
  'loan-comparison',
  'home-loan-eligibility',
  'tax-benefit',
  'debt-consolidation',
  'emi-vs-rent',
  'step-up-emi',
  'health-cover',
  'hlv',
  'motor-idv',
  'gst-fee',
] as const;

const INCLUDE = { partner: true, category: true, loan: true, insurance: true } as const;
type P = Prisma.ProductGetPayload<{ include: typeof INCLUDE }>;

const big = (v: bigint | null | undefined): string | null =>
  v === null || v === undefined ? null : v.toString();

/** Public, whitelisted product row used on lender, city and comparison pages (no internal ids). */
function brief(p: P) {
  const l = p.loan;
  const i = p.insurance;
  return {
    slug: p.slug,
    name: p.name,
    summary: p.summary,
    category: { key: p.category.key, name: p.category.name, vertical: p.category.vertical },
    lender: { name: p.partner.displayName },
    lastVerifiedAt: p.lastVerifiedAt,
    dataSource: p.dataSource,
    ...(l
      ? {
          loan: {
            minRateBps: l.minRateBps,
            maxRateBps: l.maxRateBps,
            aprBps: l.aprBps,
            minAmountMinor: big(l.minAmountMinor),
            maxAmountMinor: big(l.maxAmountMinor),
            minTenureMonths: l.minTenureMonths,
            maxTenureMonths: l.maxTenureMonths,
            processingFeeBpsMin: l.processingFeeBpsMin,
            processingFeeBpsMax: l.processingFeeBpsMax,
            prepaymentTerms: l.prepaymentTerms,
            foreclosureTerms: l.foreclosureTerms,
          },
        }
      : {}),
    ...(i
      ? {
          insurance: {
            policyType: i.policyType,
            claimSettlementRatioBps: i.claimSettlementRatioBps,
            csrYear: i.csrYear,
            csrSource: i.csrSource,
          },
        }
      : {}),
  };
}
export type ProductBrief = ReturnType<typeof brief>;

const rangeOf = (rows: P[]) => {
  const mins = rows
    .map((r) => r.loan?.minRateBps)
    .filter((x): x is number => typeof x === 'number');
  const maxs = rows
    .map((r) => r.loan?.maxRateBps)
    .filter((x): x is number => typeof x === 'number');
  return {
    minRateBps: mins.length ? Math.min(...mins) : null,
    maxRateBps: maxs.length ? Math.max(...maxs) : null,
  };
};
const newest = (rows: P[]): Date | null => {
  const ts = rows
    .map((r) => (r.lastVerifiedAt ?? r.publishedAt)?.getTime())
    .filter((x): x is number => !!x);
  return ts.length ? new Date(Math.max(...ts)) : null;
};

interface LenderEntry {
  slug: string;
  partner: P['partner'];
  products: P[];
}

@Injectable()
export class DiscoveryService {
  private readonly cache = new TtlCache<LenderEntry[]>(30_000, 4);

  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogQueries,
    events: CatalogEvents,
  ) {
    // Publish/unpublish and compliance switches must show up immediately, like the product cache.
    events.onChange(() => this.cache.clear());
  }

  /** Called after a lender profile edit so the public page reflects it at once. */
  invalidate(): void {
    this.cache.clear();
  }

  /** All visible products grouped by lender, with collision-safe slugs. */
  private lendersRaw(): Promise<LenderEntry[]> {
    return this.cache.getOrLoad('all', async () => {
      const rows = await this.prisma.product.findMany({
        where: await this.catalog.visibleWhere(),
        include: INCLUDE,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      const byPartner = new Map<string, P[]>();
      for (const r of rows) byPartner.set(r.partnerId, [...(byPartner.get(r.partnerId) ?? []), r]);
      const entries = [...byPartner.values()].map((products) => ({
        partner: products[0]!.partner,
        products,
        base: slugify(products[0]!.partner.displayName) || 'lender',
      }));
      const count = new Map<string, number>();
      for (const e of entries) count.set(e.base, (count.get(e.base) ?? 0) + 1);
      return entries
        .map((e) => ({
          slug:
            (count.get(e.base) ?? 0) > 1
              ? `${e.base}-${e.partner.publicId.slice(-4).toLowerCase()}`
              : e.base,
          partner: e.partner,
          products: e.products,
        }))
        .sort((a, b) => a.partner.displayName.localeCompare(b.partner.displayName));
    });
  }

  async partnerIdBySlug(slug: string): Promise<string | null> {
    return (await this.lendersRaw()).find((x) => x.slug === slug)?.partner.id ?? null;
  }

  private async editorial(slug: string) {
    const p = await this.prisma.contentPage.findFirst({
      where: { slug, status: 'PUBLISHED' },
      select: { title: true, bodyMarkdown: true, updatedAt: true, sources: true },
    });
    return p
      ? {
          title: p.title,
          html: renderMarkdown(p.bodyMarkdown),
          updatedAt: p.updatedAt,
          sources: p.sources,
        }
      : null;
  }

  // ------------------------------------------------------------------ lenders
  async lenders() {
    const all = await this.lendersRaw();
    return {
      data: all.map((e) => ({
        slug: e.slug,
        name: e.partner.displayName,
        kind: e.partner.lenderKind ?? null,
        logoUrl: e.partner.logoMediaId ? `/api/v1/media/${e.partner.logoMediaId}` : null,
        description: e.partner.description ?? null,
        productCount: e.products.length,
        categories: [
          ...new Map(e.products.map((p) => [p.category.key, p.category.name])).entries(),
        ].map(([key, name]) => ({ key, name })),
        updatedOn: newest(e.products),
      })),
    };
  }

  async lender(slug: string) {
    const e = (await this.lendersRaw()).find((x) => x.slug === slug);
    if (!e) return null;
    const pt = e.partner;
    const loans = e.products.filter((p) => p.loan);
    const byCat = new Map<string, P[]>();
    for (const p of e.products)
      byCat.set(p.category.key, [...(byCat.get(p.category.key) ?? []), p]);
    const nums = (f: (p: P) => number | null | undefined) =>
      loans.map(f).filter((x): x is number => typeof x === 'number');
    const ages = nums((p) => p.loan?.minAge);
    const maxAges = nums((p) => p.loan?.maxAge);
    const incomes = loans
      .map((p) => p.loan?.minMonthlyIncomeMinor)
      .filter((x): x is bigint => typeof x === 'bigint');
    const scores = nums((p) => p.loan?.minCreditScore);
    const faqs: { q: string; a: string }[] = [];
    for (const p of e.products) {
      if (!Array.isArray(p.faqs)) continue;
      for (const f of p.faqs as unknown[]) {
        const o = f as { q?: unknown; a?: unknown };
        if (typeof o?.q === 'string' && typeof o?.a === 'string' && !faqs.some((x) => x.q === o.q))
          faqs.push({ q: o.q, a: o.a });
      }
    }
    const editorial = await this.editorial(`lender-${e.slug}`);
    return {
      data: {
        slug: e.slug,
        name: pt.displayName,
        legalName: pt.legalName,
        kind: pt.lenderKind ?? null,
        logoUrl: pt.logoMediaId ? `/api/v1/media/${pt.logoMediaId}` : null,
        description: pt.description ?? null,
        websiteUrl: pt.websiteUrl ?? null,
        rbiLicenceNo: pt.rbiLicenceNo ?? null,
        irdaiRegNo: pt.irdaiRegNo ?? null,
        cities: pt.cities,
        customerCare: {
          phone: pt.customerCarePhone ?? null,
          email: pt.customerCareEmail ?? null,
          url: pt.customerCareUrl ?? null,
        },
        grievanceOfficer: {
          name: pt.grievanceOfficerName ?? null,
          email: pt.grievanceOfficerEmail ?? null,
          phone: pt.grievanceOfficerPhone ?? null,
        },
        products: e.products.map(brief),
        rates: [...byCat.entries()]
          .filter(([, rows]) => rows.some((r) => r.loan))
          .map(([key, rows]) => ({
            category: { key, name: rows[0]!.category.name },
            ...rangeOf(rows),
            productCount: rows.length,
            updatedOn: newest(rows),
          })),
        eligibility: {
          minAge: ages.length ? Math.min(...ages) : null,
          maxAge: maxAges.length ? Math.max(...maxAges) : null,
          minMonthlyIncomeMinor: incomes.length
            ? big(incomes.reduce((a, b) => (b < a ? b : a)))
            : null,
          minCreditScore: scores.length ? Math.min(...scores) : null,
          employmentTypes: [...new Set(loans.flatMap((p) => p.loan?.employmentTypes ?? []))],
          note: 'Summary across this lender’s listed products. Each product has its own criteria and the lender decides eligibility.',
        },
        faqs: faqs.slice(0, 10),
        editorial,
        updatedOn: newest(e.products),
        notice:
          "Rates and terms are supplied by the lender and are indicative. Final terms are subject to the lender's approval.",
      },
    };
  }

  // ------------------------------------------------------------------ cities
  private async loanProducts(): Promise<P[]> {
    return (await this.lendersRaw())
      .flatMap((e) => e.products)
      .filter((p) => p.loan && p.category.vertical === 'LOAN');
  }

  private cityLabelMap(products: P[]): Map<string, string> {
    const m = new Map<string, string>();
    for (const p of products) {
      for (const c of [...(p.loan?.supportedCities ?? []), ...p.partner.cities]) {
        const label = c.trim();
        const s = slugify(label);
        if (s && s !== 'in' && s !== 'india' && s !== 'all-india' && !m.has(s)) m.set(s, label);
      }
    }
    return m;
  }

  private coversExplicitly(p: P, citySlug: string): boolean {
    return [...(p.loan?.supportedCities ?? []), ...p.partner.cities].some(
      (c) => slugify(c) === citySlug,
    );
  }

  private isNational(p: P): boolean {
    return (p.loan?.supportedCities.length ?? 0) === 0;
  }

  /** Cities with at least one explicitly covering product, per category, flagged indexable when >= 2. */
  async cities(categoryKey?: string) {
    const products = (await this.loanProducts()).filter(
      (p) => !categoryKey || p.category.key === categoryKey,
    );
    const labels = this.cityLabelMap(products);
    const out: {
      category: { key: string; name: string };
      city: string;
      slug: string;
      productCount: number;
      indexable: boolean;
    }[] = [];
    const cats = new Map<string, string>(products.map((p) => [p.category.key, p.category.name]));
    for (const [ckey, cname] of cats)
      for (const [slug, label] of labels) {
        const n = products.filter(
          (p) => p.category.key === ckey && this.coversExplicitly(p, slug),
        ).length;
        if (n > 0)
          out.push({
            category: { key: ckey, name: cname },
            city: label,
            slug,
            productCount: n,
            indexable: n >= 2,
          });
      }
    return {
      data: out.sort(
        (a, b) => a.category.key.localeCompare(b.category.key) || a.slug.localeCompare(b.slug),
      ),
    };
  }

  async city(categoryKey: string, citySlug: string) {
    const products = (await this.loanProducts()).filter((p) => p.category.key === categoryKey);
    if (!products.length) return null;
    const label = this.cityLabelMap(products).get(citySlug);
    if (!label) return null;
    const explicit = products.filter((p) => this.coversExplicitly(p, citySlug));
    const national = products.filter(
      (p) => !this.coversExplicitly(p, citySlug) && this.isNational(p),
    );
    if (!explicit.length && !national.length) return null;
    const editorial = await this.editorial(`city-${categoryKey}-${citySlug}`);
    const shown = [...explicit, ...national];
    const faqs: { q: string; a: string }[] = [];
    for (const p of shown)
      if (Array.isArray(p.faqs))
        for (const f of p.faqs as unknown[]) {
          const o = f as { q?: unknown; a?: unknown };
          if (
            typeof o?.q === 'string' &&
            typeof o?.a === 'string' &&
            !faqs.some((x) => x.q === o.q)
          )
            faqs.push({ q: o.q, a: o.a });
        }
    return {
      data: {
        category: { key: categoryKey, name: products[0]!.category.name },
        city: label,
        citySlug,
        // Thin/duplicate-content guard: only pages with >= 2 products that explicitly serve the city are indexable.
        indexable: explicit.length >= 2,
        explicitCount: explicit.length,
        rateRange: rangeOf(shown),
        updatedOn: newest(shown),
        products: explicit.map(brief),
        nationalProducts: national.map(brief),
        lenders: [...new Set(shown.map((p) => p.partner.displayName))],
        faqs: faqs.slice(0, 8),
        editorial,
        notice:
          "Rates and terms are supplied by lenders and are indicative. Availability in your pincode is the lender's decision.",
      },
    };
  }

  // ------------------------------------------------------------------ compare
  async compareLenders(a: string, b: string, categoryKey?: string) {
    if (a === b) return null;
    const all = await this.lendersRaw();
    const A = all.find((x) => x.slug === a);
    const B = all.find((x) => x.slug === b);
    if (!A || !B) return null;
    const keys = (e: LenderEntry) => new Set(e.products.map((p) => p.category.key));
    const common = [...keys(A)].filter((k) => keys(B).has(k)).sort();
    if (!common.length) return null;
    const category = categoryKey ?? common[0]!;
    if (!common.includes(category)) return null;
    const pa = A.products.filter((p) => p.category.key === category);
    const pb = B.products.filter((p) => p.category.key === category);
    const side = (e: LenderEntry, rows: P[]) => {
      const loans = rows.filter((r) => r.loan);
      const min = (f: (p: P) => number | null | undefined) => {
        const v = loans.map(f).filter((x): x is number => typeof x === 'number');
        return v.length ? Math.min(...v) : null;
      };
      const max = (f: (p: P) => number | null | undefined) => {
        const v = loans.map(f).filter((x): x is number => typeof x === 'number');
        return v.length ? Math.max(...v) : null;
      };
      const amt = (pick: 'min' | 'max') => {
        const v = loans
          .map((r) => (pick === 'min' ? r.loan?.minAmountMinor : r.loan?.maxAmountMinor))
          .filter((x): x is bigint => typeof x === 'bigint');
        if (!v.length) return null;
        return big(v.reduce((x, y) => (pick === 'min' ? (y < x ? y : x) : y > x ? y : x)));
      };
      return {
        slug: e.slug,
        name: e.partner.displayName,
        productCount: rows.length,
        minRateBps: min((p) => p.loan?.minRateBps),
        maxRateBps: max((p) => p.loan?.maxRateBps),
        minAmountMinor: amt('min'),
        maxAmountMinor: amt('max'),
        minTenureMonths: min((p) => p.loan?.minTenureMonths),
        maxTenureMonths: max((p) => p.loan?.maxTenureMonths),
        processingFeeBpsMin: min((p) => p.loan?.processingFeeBpsMin),
        processingFeeBpsMax: max((p) => p.loan?.processingFeeBpsMax),
        prepaymentTerms: loans.find((r) => r.loan?.prepaymentTerms)?.loan?.prepaymentTerms ?? null,
        foreclosureTerms:
          loans.find((r) => r.loan?.foreclosureTerms)?.loan?.foreclosureTerms ?? null,
        updatedOn: newest(rows),
        products: rows.map(brief),
      };
    };
    return {
      data: {
        category: { key: category, name: pa[0]!.category.name },
        commonCategories: common,
        a: side(A, pa),
        b: side(B, pb),
        editorial: await this.editorial(`compare-${A.slug}-vs-${B.slug}`),
        indexable: true,
        notice:
          'Side-by-side facts from lender-supplied data. This is not a ranking or a recommendation; the better choice depends on your profile and the lender’s final offer.',
      },
    };
  }

  // ------------------------------------------------------------------ sitemap contributions
  async sitemapEntries(): Promise<{ loc: string; lastmod: Date }[]> {
    const now = new Date();
    const out: { loc: string; lastmod: Date }[] = [
      { loc: '/lenders', lastmod: now },
      { loc: '/glossary', lastmod: now },
      { loc: '/learn', lastmod: now },
      { loc: '/calculators', lastmod: now },
      ...CALCULATOR_SLUGS.map((s) => ({ loc: `/calculators/${s}`, lastmod: now })),
    ];
    const lenders = await this.lendersRaw();
    for (const e of lenders)
      out.push({ loc: `/lenders/${e.slug}`, lastmod: newest(e.products) ?? now });
    const products = await this.loanProducts();
    const byCategory = new Map<string, P[]>();
    for (const p of products)
      byCategory.set(p.category.key, [...(byCategory.get(p.category.key) ?? []), p]);
    // Rate tracker pages are hidden on the site (they redirect), so they are left out of the sitemap.
    void byCategory;
    for (const c of (await this.cities()).data)
      if (c.indexable) out.push({ loc: `/loans/${c.category.key}/in/${c.slug}`, lastmod: now });
    // Comparison pages: bounded pairs of lenders per shared category.
    const perCat = new Map<string, LenderEntry[]>();
    for (const e of lenders)
      for (const k of new Set(e.products.map((p) => p.category.key)))
        perCat.set(k, [...(perCat.get(k) ?? []), e]);
    for (const [k, es] of perCat) {
      const top = es.slice(0, 8);
      for (let i = 0; i < top.length; i++)
        for (let j = i + 1; j < top.length; j++)
          out.push({
            loc: `/compare/${top[i]!.slug}-vs-${top[j]!.slug}?category=${k}`,
            lastmod: now,
          });
    }
    const terms = await this.prisma.glossaryTerm.findMany({
      where: { status: 'PUBLISHED', locale: 'en' },
      select: { slug: true, updatedAt: true },
    });
    for (const t of terms) out.push({ loc: `/glossary/${t.slug}`, lastmod: t.updatedAt });
    return out;
  }
}
