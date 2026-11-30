import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { CacheService, SharedTtlCache } from '../../infrastructure/cache/cache.service';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { DiscoveryService } from '../discovery/discovery.service';
import { CatalogQueries } from '../products/catalog.public';

export interface SeriesPoint {
  date: string;
  minBps: number | null;
  maxBps: number | null;
}

const DAY_MS = 86_400_000;

@Injectable()
export class RatesService implements OnModuleInit {
  private readonly log = new Logger(RatesService.name);
  private readonly cache: SharedTtlCache<unknown>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
    private readonly catalog: CatalogQueries,
    private readonly discovery: DiscoveryService,
    cache: CacheService,
  ) {
    this.cache = cache.shared<unknown>('rates', 30_000, 200);
  }

  onModuleInit(): void {
    // Idempotent and cheap: re-runs every 6 hours, writes at most one row per product per ~day unless the range changed.
    this.jobs.register(
      'rates.snapshot',
      async () => {
        const n = await this.snapshotPublished('daily-job');
        const a = await this.evaluateAlerts();
        this.log.log(`rate snapshots written: ${n}; price alerts fired: ${a}`);
      },
      { recurringMs: 6 * 3_600_000 },
    );
  }

  // ------------------------------------------------------------------ snapshots
  /**
   * Snapshots the rate range of every visible loan product. A product gets a new row when none exists in the
   * last 23 hours or when its range differs from the latest row, so the history shows real changes promptly.
   */
  async snapshotPublished(source: string, productIds?: string[]): Promise<number> {
    const where: Prisma.ProductWhereInput = {
      AND: [
        await this.catalog.visibleWhere(),
        { loan: { isNot: null } },
        productIds ? { id: { in: productIds } } : {},
      ],
    };
    const products = await this.prisma.product.findMany({
      where,
      select: {
        id: true,
        partnerId: true,
        categoryId: true,
        loan: { select: { minRateBps: true, maxRateBps: true } },
      },
    });
    if (!products.length) return 0;
    const latest = await this.prisma.$queryRaw<
      {
        product_id: string;
        captured_at: Date;
        rate_min_bps: number | null;
        rate_max_bps: number | null;
      }[]
    >(Prisma.sql`
      SELECT DISTINCT ON (product_id) product_id, captured_at, rate_min_bps, rate_max_bps
      FROM rate_snapshots WHERE product_id = ANY(${products.map((p) => p.id)}::uuid[])
      ORDER BY product_id, captured_at DESC`);
    const byProduct = new Map(latest.map((l) => [l.product_id, l]));
    const cutoff = Date.now() - 23 * 3_600_000;
    const rows: Prisma.RateSnapshotCreateManyInput[] = [];
    for (const p of products) {
      const min = p.loan?.minRateBps ?? null;
      const max = p.loan?.maxRateBps ?? null;
      if (min === null && max === null) continue;
      const l = byProduct.get(p.id);
      const unchanged = l && l.rate_min_bps === min && l.rate_max_bps === max;
      if (l && unchanged && l.captured_at.getTime() > cutoff) continue;
      if (l && unchanged && source === 'alert-baseline') continue;
      rows.push({
        productId: p.id,
        partnerId: p.partnerId,
        categoryId: p.categoryId,
        rateMinBps: min,
        rateMaxBps: max,
        source,
      });
    }
    if (rows.length) await this.prisma.rateSnapshot.createMany({ data: rows });
    return rows.length;
  }

  // ------------------------------------------------------------------ public reads
  private async series(opts: {
    categoryId?: string;
    partnerId?: string;
    days: number;
  }): Promise<SeriesPoint[]> {
    const since = new Date(Date.now() - opts.days * DAY_MS);
    const rows = await this.prisma.$queryRaw<
      { d: Date; min_bps: number | null; max_bps: number | null }[]
    >(Prisma.sql`
      SELECT date_trunc('day', rs.captured_at) AS d, MIN(rs.rate_min_bps) AS min_bps, MAX(rs.rate_max_bps) AS max_bps
      FROM rate_snapshots rs
      LEFT JOIN products p ON p.id = rs.product_id
      WHERE rs.captured_at >= ${since}
        AND (rs.product_id IS NULL OR (p.status = 'PUBLISHED' AND p.enabled))
        ${opts.categoryId ? Prisma.sql`AND COALESCE(rs.category_id, p.category_id) = ${opts.categoryId}::uuid` : Prisma.empty}
        ${opts.partnerId ? Prisma.sql`AND COALESCE(rs.partner_id, p.partner_id) = ${opts.partnerId}::uuid` : Prisma.empty}
      GROUP BY 1 ORDER BY 1`);
    return rows.map((r) => ({
      date: r.d.toISOString().slice(0, 10),
      minBps: r.min_bps,
      maxBps: r.max_bps,
    }));
  }

  async history(categoryKey: string, lenderSlug: string | undefined, days: number) {
    const cat = await this.prisma.productCategory.findUnique({ where: { key: categoryKey } });
    if (!cat || !cat.active) return null;
    let partnerId: string | undefined;
    if (lenderSlug) {
      partnerId = (await this.discovery.partnerIdBySlug(lenderSlug)) ?? undefined;
      if (!partnerId) return null;
    }
    const key = `h:${categoryKey}:${lenderSlug ?? ''}:${days}`;
    return this.cache.getOrLoad(key, async () => ({
      data: {
        category: { key: cat.key, name: cat.name },
        lender: lenderSlug ?? null,
        days,
        series: await this.series({ categoryId: cat.id, partnerId, days }),
        note: 'Daily lowest and highest advertised rate across the lender-supplied ranges we have recorded. Days without a recorded change are omitted.',
      },
    })) as Promise<{ data: unknown }>;
  }

  async byCategory(categoryKey: string) {
    const cat = await this.prisma.productCategory.findUnique({ where: { key: categoryKey } });
    if (!cat || !cat.active || cat.vertical !== 'LOAN') return null;
    const products = await this.prisma.product.findMany({
      where: {
        AND: [await this.catalog.visibleWhere(), { categoryId: cat.id }, { loan: { isNot: null } }],
      },
      include: { partner: true, loan: true },
    });
    const lenders = await this.discovery.lenders();
    const slugByName = new Map(lenders.data.map((l) => [l.name, l.slug]));
    const byPartner = new Map<string, typeof products>();
    for (const p of products)
      byPartner.set(p.partnerId, [...(byPartner.get(p.partnerId) ?? []), p]);
    const rows = [...byPartner.values()].map((ps) => {
      const mins = ps
        .map((p) => p.loan?.minRateBps)
        .filter((x): x is number => typeof x === 'number');
      const maxs = ps
        .map((p) => p.loan?.maxRateBps)
        .filter((x): x is number => typeof x === 'number');
      const ts = ps
        .map((p) => (p.lastVerifiedAt ?? p.publishedAt)?.getTime())
        .filter((x): x is number => !!x);
      return {
        lender: {
          name: ps[0]!.partner.displayName,
          slug: slugByName.get(ps[0]!.partner.displayName) ?? null,
        },
        minRateBps: mins.length ? Math.min(...mins) : null,
        maxRateBps: maxs.length ? Math.max(...maxs) : null,
        productCount: ps.length,
        updatedOn: ts.length ? new Date(Math.max(...ts)) : null,
        dataSources: [
          ...new Set(ps.map((p) => p.dataSource).filter((x): x is string => !!x)),
        ].slice(0, 3),
      };
    });
    rows.sort(
      (a, b) =>
        (a.minRateBps ?? 1e9) - (b.minRateBps ?? 1e9) || a.lender.name.localeCompare(b.lender.name),
    );
    const allUpdated = rows.map((r) => r.updatedOn?.getTime()).filter((x): x is number => !!x);
    return {
      data: {
        category: { key: cat.key, name: cat.name },
        updatedOn: allUpdated.length ? new Date(Math.max(...allUpdated)) : null,
        lenders: rows,
        history: await this.series({ categoryId: cat.id, days: 180 }),
        notice:
          'Advertised rate ranges supplied by lenders; the rate you get depends on your profile and the lender’s decision. The table is sorted by lowest advertised rate and is not a recommendation.',
      },
    };
  }

  // ------------------------------------------------------------------ alerts
  /** Lowest recorded range-start for a watched subject using each product's latest snapshot at or before `at`. */
  private async bestRateAt(
    subject: { productId: string } | { categoryId: string },
    at: Date,
  ): Promise<number | null> {
    const rows = await this.prisma.$queryRaw<{ r: number | null }[]>(Prisma.sql`
      SELECT MIN(x.rate_min_bps) AS r FROM (
        SELECT DISTINCT ON (rs.product_id) rs.rate_min_bps
        FROM rate_snapshots rs JOIN products p ON p.id = rs.product_id
        WHERE rs.captured_at <= ${at} AND rs.rate_min_bps IS NOT NULL AND p.status = 'PUBLISHED' AND p.enabled
          ${'productId' in subject ? Prisma.sql`AND rs.product_id = ${subject.productId}::uuid` : Prisma.sql`AND p.category_id = ${subject.categoryId}::uuid`}
        ORDER BY rs.product_id, rs.captured_at DESC) x`);
    return rows[0]?.r ?? null;
  }

  /** Fires in-app notifications for active alerts whose watched rate dropped >= threshold since the last reference. */
  async evaluateAlerts(): Promise<number> {
    const alerts = await this.prisma.priceAlert.findMany({
      where: { active: true },
      include: {
        customer: { select: { userId: true, anonymizedAt: true } },
        product: { select: { name: true, slug: true } },
      },
    });
    let fired = 0;
    const now = new Date();
    for (const a of alerts) {
      if (a.customer.anonymizedAt) continue;
      const subject = a.productId
        ? { productId: a.productId }
        : a.categoryId
          ? { categoryId: a.categoryId }
          : null;
      if (!subject) continue;
      const refTime =
        a.lastNotifiedAt && a.lastNotifiedAt > a.createdAt ? a.lastNotifiedAt : a.createdAt;
      const [ref, cur] = await Promise.all([
        this.bestRateAt(subject, refTime),
        this.bestRateAt(subject, now),
      ]);
      if (ref === null || cur === null || ref - cur < a.thresholdBps) continue;
      let title: string;
      let link: string;
      if (a.product) {
        title = `Rate drop on ${a.product.name}`;
        link = `/products/${a.product.slug}`;
      } else {
        const cat = await this.prisma.productCategory.findUnique({
          where: { id: a.categoryId! },
          select: { key: true, name: true },
        });
        title = `Lower rates for ${cat?.name ?? 'your watched category'}`;
        link = cat ? `/loans/${cat.key}` : '/loans';
      }
      const pct = (b: number) => `${(b / 100).toFixed(2)}%`;
      await this.prisma.$transaction([
        this.prisma.inAppNotification.create({
          data: {
            userId: a.customer.userId,
            kind: 'PRICE_ALERT',
            title,
            body: `The lowest advertised rate moved from ${pct(ref)} to ${pct(cur)} (down ${((ref - cur) / 100).toFixed(2)} points). Rates are indicative; confirm with the lender.`,
            link,
          },
        }),
        this.prisma.priceAlert.update({ where: { id: a.id }, data: { lastNotifiedAt: now } }),
      ]);
      fired++;
    }
    return fired;
  }
}
