import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, Matches } from 'class-validator';
import type { Response } from 'express';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { CacheService, SharedTtlCache } from '../../infrastructure/cache/cache.service';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { renderFigures } from '../seo/figures';
import { CatalogVisibility } from './catalog-visibility';
import { FigureService } from './figure.service';
import { buttonLabel } from '../apply/consent';
import { Public } from '../../common/decorators/auth.decorators';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { describeCategory, publicFieldLabels } from './category-schemas';
import { buildCostIllustration, FeeInput, presentCostIllustration } from './cost-illustration';
import { PublicListQuery } from './products.dto';
import { activeSlabWhere } from './rate-slabs';

/** Relations loaded for public reads. Only ACTIVE, in-force rate slabs are ever loaded. */
const includeFor = (now: Date) =>
  ({
    loan: true,
    insurance: true,
    attributes: true,
    category: true,
    loanFees: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
    rateSlabs: {
      where: activeSlabWhere(now),
      orderBy: [{ minScore: 'asc' }, { rateBps: 'asc' }],
    },
    riders: { orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }] },
    partner: {
      include: {
        insurerStats: { orderBy: [{ year: 'desc' }, { source: 'asc' }], take: 6 },
        integrations: { where: { kind: 'LEAD_SUBMISSION', enabled: true }, select: { id: true } },
      },
    },
  }) satisfies Prisma.ProductInclude;
type PublicProduct = Prisma.ProductGetPayload<{ include: ReturnType<typeof includeFor> }>;

/** Data older than this is shown with a stale-data warning by clients. */
export const STALE_AFTER_DAYS = 90;

const rateText = (bps: number): string => {
  const whole = Math.trunc(bps / 100);
  const frac = String(bps % 100).padStart(2, '0');
  return `${whole}.${frac}%`;
};
/** Indian digit grouping for paise -> rupees, integer maths only. */
function inr(minor: bigint): string {
  const rupees = minor / 100n;
  const paise = minor % 100n;
  const s = rupees.toString();
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `₹${grouped}${paise ? `.${paise.toString().padStart(2, '0')}` : ''}`;
}
type Fee = PublicProduct['loanFees'][number];
function feeText(f: Fee): string {
  const parts: string[] = [];
  if (f.flatMinor !== null) parts.push(f.flatMinor === 0n ? 'Nil' : inr(f.flatMinor));
  if (f.percentBps !== null) parts.push(rateText(f.percentBps));
  const bounds: string[] = [];
  if (f.minMinor !== null) bounds.push(`min ${inr(f.minMinor)}`);
  if (f.maxMinor !== null) bounds.push(`max ${inr(f.maxMinor)}`);
  let t = parts.join(' + ') || 'Amount not supplied';
  if (bounds.length) t += ` (${bounds.join(', ')})`;
  if (f.gstApplicable && t !== 'Nil') t += ' + GST';
  if (f.appliesWhen) t += `; ${f.appliesWhen}`;
  return t;
}

function toFeeInputs(p: { loanFees: PublicProduct['loanFees'] }): FeeInput[] {
  return p.loanFees.map((f) => ({
    kind: f.kind,
    label: f.label,
    flatMinor: f.flatMinor,
    percentBps: f.percentBps,
    minMinor: f.minMinor,
    maxMinor: f.maxMinor,
    gstApplicable: f.gstApplicable,
    platformFee: f.platformFee,
  }));
}

function freshness(lastVerifiedAt: Date | null) {
  if (!lastVerifiedAt)
    return { lastVerifiedAt: null, ageDays: null, stale: true, staleAfterDays: STALE_AFTER_DAYS };
  const ageDays = Math.floor((Date.now() - lastVerifiedAt.getTime()) / 86_400_000);
  return {
    lastVerifiedAt,
    ageDays,
    stale: ageDays > STALE_AFTER_DAYS,
    staleAfterDays: STALE_AFTER_DAYS,
  };
}

/** Whitelisted public projection: no internal ids, notes, authorship or partner contacts. */
function toPublic(p: PublicProduct) {
  const { loan: l, insurance: i } = p;
  const pa = p.partner;
  const hasGrievance =
    pa.grievanceOfficerName || pa.grievanceOfficerEmail || pa.grievanceOfficerPhone;
  const hasCare = pa.customerCarePhone || pa.customerCareEmail || pa.customerCareUrl;
  return {
    slug: p.slug,
    name: p.name,
    summary: p.summary,
    description: p.description,
    benefits: p.benefits,
    category: { key: p.category.key, name: p.category.name, vertical: p.category.vertical },
    provider: {
      id: pa.publicId,
      name: pa.displayName,
      kind: pa.lenderKind,
      logoUrl: pa.logoMediaId ? `/api/v1/media/${pa.logoMediaId}` : null,
      rbiLicenceNo: pa.rbiLicenceNo,
      irdaiRegNo: pa.irdaiRegNo,
      description: pa.description,
      websiteUrl: pa.websiteUrl,
      cities: pa.cities,
      grievanceOfficer: hasGrievance
        ? {
            name: pa.grievanceOfficerName,
            email: pa.grievanceOfficerEmail,
            phone: pa.grievanceOfficerPhone,
          }
        : null,
      customerCare: hasCare
        ? { phone: pa.customerCarePhone, email: pa.customerCareEmail, url: pa.customerCareUrl }
        : null,
      rating:
        pa.ratingValue !== null
          ? {
              value: Number(pa.ratingValue),
              count: pa.ratingCount,
              source: pa.ratingSource,
              asOf: pa.ratingAsOf,
            }
          : null,
    },
    faqs: p.faqs,
    disclaimers: p.disclaimers,
    documentsRequired: p.documentsRequired,
    seo: { title: p.metaTitle ?? p.name, description: p.metaDescription ?? p.summary },
    // Whether a provider hand-off exists. The URL itself is never exposed: the visitor is sent through /go/<token>,
    // so the click is recorded and the destination cannot be swapped by a query string.
    apply: p.partnerApplyUrl
      ? { available: true, buttonLabel: buttonLabel(p.category.vertical as 'LOAN' | 'INSURANCE') }
      : { available: false },
    // An enquiry is offered only when it can reach the provider (an enabled lead integration). Real providers listed
    // from their published information, with no partnership yet, get the hand-off to their own site instead.
    enquiry: { available: p.isSample || pa.integrations.length > 0 },
    dataSource: p.dataSource,
    lastVerifiedAt: p.lastVerifiedAt,
    freshness: freshness(p.lastVerifiedAt),
    publishedAt: p.publishedAt,
    ...(l ? { loan: { ...l, productId: undefined } } : {}),
    ...(i ? { insurance: { ...i, productId: undefined } } : {}),
    ...(l
      ? {
          fees: p.loanFees.map((f) => ({
            kind: f.kind,
            label: f.label,
            flatMinor: f.flatMinor,
            percentBps: f.percentBps,
            minMinor: f.minMinor,
            maxMinor: f.maxMinor,
            gstApplicable: f.gstApplicable,
            appliesWhen: f.appliesWhen,
            platformFee: f.platformFee,
          })),
          rateSlabs: p.rateSlabs.map((s) => ({
            version: s.version,
            effectiveFrom: s.effectiveFrom,
            effectiveTo: s.effectiveTo,
            minScore: s.minScore,
            maxScore: s.maxScore,
            minIncomeMinor: s.minIncomeMinor,
            employerCategory: s.employerCategory,
            minLtvBps: s.minLtvBps,
            maxLtvBps: s.maxLtvBps,
            minAmountMinor: s.minAmountMinor,
            maxAmountMinor: s.maxAmountMinor,
            minTenureMonths: s.minTenureMonths,
            maxTenureMonths: s.maxTenureMonths,
            rateBps: s.rateBps,
            feeBps: s.feeBps,
          })),
          costIllustration: presentCostIllustration(buildCostIllustration(l, toFeeInputs(p))),
        }
      : {}),
    ...(i
      ? {
          riders: p.riders.map((r) => ({
            key: r.key,
            label: r.label,
            description: r.description,
            optional: r.optional,
            premiumNote: r.premiumNote,
          })),
          insurerStats: pa.insurerStats.map((s) => ({
            year: s.year,
            csrIndividualBps: s.csrIndividualBps,
            csrGroupBps: s.csrGroupBps,
            icrBps: s.icrBps,
            solvencyRatioBps: s.solvencyRatioBps,
            source: s.source,
            sourceUrl: s.sourceUrl,
            verifiedAt: s.verifiedAt,
          })),
        }
      : {}),
    attributes: p.attributes.map((a) => ({
      key: a.key,
      value: a.valueNum !== null ? Number(a.valueNum) : (a.valueText ?? a.valueBool),
      unit: a.unit,
      source: a.source,
      verifiedAt: a.verifiedAt,
    })),
    notice:
      "Rates, charges and terms are supplied by the provider and are indicative. Final terms are subject to the provider's approval.",
  };
}

/**
 * List responses are projected on purpose. The full `toPublic` shape is ~7 KB a row (prose, FAQs, rate slabs,
 * riders, insurer stats, provider contact blocks); a 75-row catalogue came to over half a megabyte and a slow
 * link made the browser's fetch give up, which callers then swallowed as an empty catalogue. The card, the
 * home strip and search read only the scalars below. Rule: strip prose, keep the scalars the list UI reads
 * (a projection that drops a scalar blanks a pill silently). Detail pages still use the full `toPublic`.
 */
const includeForList = () =>
  ({
    loan: true,
    insurance: true,
    attributes: true,
    category: true,
    loanFees: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
    partner: true,
  }) satisfies Prisma.ProductInclude;
type PublicListRow = Prisma.ProductGetPayload<{ include: ReturnType<typeof includeForList> }>;

function toPublicListItem(p: PublicListRow) {
  const { loan: l, insurance: i, partner: pa } = p;
  return {
    slug: p.slug,
    name: p.name,
    summary: p.summary,
    category: { key: p.category.key, name: p.category.name, vertical: p.category.vertical },
    provider: {
      id: pa.publicId,
      name: pa.displayName,
      kind: pa.lenderKind,
      logoUrl: pa.logoMediaId ? `/api/v1/media/${pa.logoMediaId}` : null,
      rating:
        pa.ratingValue !== null
          ? {
              value: Number(pa.ratingValue),
              count: pa.ratingCount,
              source: pa.ratingSource,
              asOf: pa.ratingAsOf,
            }
          : null,
    },
    dataSource: p.dataSource,
    lastVerifiedAt: p.lastVerifiedAt,
    freshness: freshness(p.lastVerifiedAt),
    publishedAt: p.publishedAt,
    ...(l
      ? {
          loan: {
            loanType: l.loanType,
            minAmountMinor: l.minAmountMinor,
            maxAmountMinor: l.maxAmountMinor,
            minRateBps: l.minRateBps,
            maxRateBps: l.maxRateBps,
            aprBps: l.aprBps,
            minTenureMonths: l.minTenureMonths,
            maxTenureMonths: l.maxTenureMonths,
            processingFeeBpsMin: l.processingFeeBpsMin,
            processingFeeBpsMax: l.processingFeeBpsMax,
            minAge: l.minAge,
            maxAge: l.maxAge,
            employmentTypes: l.employmentTypes,
            minMonthlyIncomeMinor: l.minMonthlyIncomeMinor,
            rateType: l.rateType,
            instant: l.instant,
          },
          fees: p.loanFees.map((f) => ({
            kind: f.kind,
            label: f.label,
            flatMinor: f.flatMinor,
            percentBps: f.percentBps,
            minMinor: f.minMinor,
            maxMinor: f.maxMinor,
            gstApplicable: f.gstApplicable,
            appliesWhen: f.appliesWhen,
            platformFee: f.platformFee,
          })),
          // The listing carries the same enriched cost illustration as the detail (a list projection must keep every
          // field a list reader depends on: this one was dropped by the first projection and caught by the E1 e2e).
          costIllustration: presentCostIllustration(buildCostIllustration(l, toFeeInputs(p))),
        }
      : {}),
    ...(i
      ? {
          insurance: {
            policyType: i.policyType,
            minCoverMinor: i.minCoverMinor,
            maxCoverMinor: i.maxCoverMinor,
            minEntryAge: i.minEntryAge,
            maxEntryAge: i.maxEntryAge,
            minTermYears: i.minTermYears,
            maxTermYears: i.maxTermYears,
            waitingPeriodDays: i.waitingPeriodDays,
            claimSettlementRatioBps: i.claimSettlementRatioBps,
            csrYear: i.csrYear,
            premiumFromMinor: i.premiumFromMinor,
            premiumAsOf: i.premiumAsOf,
            premiumSource: i.premiumSource,
          },
        }
      : {}),
    attributes: p.attributes.map((a) => ({
      key: a.key,
      value: a.valueNum !== null ? Number(a.valueNum) : (a.valueText ?? a.valueBool),
      unit: a.unit,
      source: a.source,
      verifiedAt: a.verifiedAt,
    })),
  };
}

interface PublicCategories {
  data: {
    key: string;
    name: string;
    vertical: string;
    sortOrder: number;
    attributes: { key: string; label: string; unit: string | null; comparable: boolean }[];
    fields: ReturnType<typeof publicFieldLabels>;
    productCount: number;
  }[];
  meta: { insuranceEnabled: boolean };
}

/** attributeSchema is free-form admin JSON: keep only well-formed entries and whitelisted fields. */
function publicAttributes(schema: unknown): PublicCategories['data'][number]['attributes'] {
  if (!Array.isArray(schema)) return [];
  const out: PublicCategories['data'][number]['attributes'] = [];
  for (const raw of schema) {
    if (typeof raw !== 'object' || raw === null) continue;
    const a = raw as Record<string, unknown>;
    if (typeof a.key !== 'string' || typeof a.label !== 'string') continue;
    out.push({
      key: a.key,
      label: a.label,
      unit: typeof a.unit === 'string' ? a.unit : null,
      comparable: a.comparable === true,
    });
  }
  return out;
}

function encodeCursor(c: { sortOrder: number; name: string; id: string }): string {
  return Buffer.from(JSON.stringify(c)).toString('base64url');
}
function decodeCursor(raw: string): { sortOrder: number; name: string; id: string } {
  try {
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (typeof c.sortOrder === 'number' && typeof c.name === 'string' && typeof c.id === 'string')
      return { sortOrder: c.sortOrder, name: c.name, id: c.id };
  } catch {
    /* fall through */
  }
  throw new BadRequestException('invalid cursor');
}

@Injectable()
export class CatalogQueries {
  // Public data is identical for every caller, so a few seconds of in-process caching is safe and removes most read load.
  // Product/compliance changes clear it immediately in this process; other instances converge within TTL.
  private readonly listCache: SharedTtlCache<{
    data: ReturnType<typeof toPublicListItem>[];
    meta: object;
  }>;
  private readonly catCache: SharedTtlCache<PublicCategories>;
  private readonly slugCache: SharedTtlCache<PublicProduct | null>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    events: CatalogEvents,
    @Inject(APP_ENV) private readonly env: Env,
    cache: CacheService,
    private readonly visibility: CatalogVisibility,
  ) {
    // shared across instances when Redis is configured; per-process otherwise
    this.listCache = cache.shared('catalog:list', env.CATALOG_CACHE_TTL_MS);
    this.catCache = cache.shared('catalog:cat', env.CATALOG_CACHE_TTL_MS);
    this.slugCache = cache.shared('catalog:slug', env.CATALOG_CACHE_TTL_MS);
    events.onChange(() => {
      this.listCache.clear();
      this.slugCache.clear();
      this.catCache.clear();
    });
  }

  /** Visible = published + enabled + partner still approved + (insurance only while the compliance switch is on). */
  visibleWhere(): Promise<Prisma.ProductWhereInput> {
    return this.visibility.where();
  }

  categories() {
    return this.catCache.getOrLoad('all', () => this.categoriesUncached());
  }

  private async categoriesUncached(): Promise<PublicCategories> {
    const insuranceEnabled = !!(await this.settings.get<boolean>(
      'compliance.insurance_distribution_enabled',
    ));
    const [cats, counts] = await Promise.all([
      this.prisma.productCategory.findMany({
        where: { active: true, ...(insuranceEnabled ? {} : { vertical: { not: 'INSURANCE' } }) },
        orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
      }),
      this.prisma.product.groupBy({
        by: ['categoryId'],
        where: await this.visibleWhere(),
        _count: { _all: true },
      }),
    ]);
    const byCat = new Map(counts.map((c) => [c.categoryId, c._count._all]));
    return {
      data: cats.map((c) => ({
        key: c.key,
        name: c.name,
        vertical: c.vertical,
        sortOrder: c.sortOrder,
        attributes: publicAttributes(c.attributeSchema),
        fields: publicFieldLabels(c.key, c.vertical),
        productCount: byCat.get(c.id) ?? 0,
      })),
      meta: { insuranceEnabled },
    };
  }

  list(q: PublicListQuery) {
    // Only the bounded-cardinality reads are memoised (browse, category, vertical, partner, sort, page).
    // Free text, city, amount and cursor queries go straight to the database: they are unbounded in
    // number (so the cache would just churn) and must never serve a stale search.
    const cacheable =
      q.q === undefined && q.city === undefined && q.amountMinor === undefined && !q.cursor;
    return cacheable
      ? this.listCache.getOrLoad(JSON.stringify(q), () => this.listUncached(q))
      : this.listUncached(q);
  }

  private async listUncached(q: PublicListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const base = await this.visibleWhere();
    const and: Prisma.ProductWhereInput[] = [base];
    if (q.category) and.push({ category: { key: q.category } });
    if (q.vertical) and.push({ category: { vertical: q.vertical } });
    if (q.partner) and.push({ partner: { publicId: q.partner } });
    if (q.q) and.push({ name: { contains: q.q, mode: 'insensitive' } });
    if (q.city)
      and.push({
        OR: [
          {
            loan: {
              OR: [{ supportedCities: { isEmpty: true } }, { supportedCities: { has: q.city } }],
            },
          },
          { loan: null },
        ],
      });
    if (q.amountMinor !== undefined)
      and.push({
        loan: {
          OR: [{ maxAmountMinor: null }, { maxAmountMinor: { gte: BigInt(q.amountMinor) } }],
        },
      });
    // Keyset ("after") pagination: default order only (sortOrder, name, id). OFFSET re-scans every skipped
    // row and can skip or repeat rows while the table changes between page requests; a cursor cannot.
    // `page` stays for numbered pagers on small result sets.
    let after: { sortOrder: number; name: string; id: string } | null = null;
    if (q.cursor) {
      if (q.sort) throw new BadRequestException('cursor is only supported with the default order');
      after = decodeCursor(q.cursor);
      and.push({
        OR: [
          { sortOrder: { gt: after.sortOrder } },
          { sortOrder: after.sortOrder, name: { gt: after.name } },
          { sortOrder: after.sortOrder, name: after.name, id: { gt: after.id } },
        ],
      });
    }
    const where: Prisma.ProductWhereInput = { AND: and };
    // `id` is the final tiebreaker in every order: without a unique key, rows with equal sort values can
    // swap places between two page requests (one repeated, one skipped).
    const orderBy: Prisma.ProductOrderByWithRelationInput[] =
      q.sort === 'name'
        ? [{ name: 'asc' }, { id: 'asc' }]
        : q.sort === 'updated'
          ? [{ updatedAt: 'desc' }, { id: 'asc' }]
          : q.sort === 'rate_asc'
            ? [{ loan: { minRateBps: { sort: 'asc', nulls: 'last' } } }, { id: 'asc' }]
            : [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }];
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: includeForList(),
        orderBy,
        ...(after ? {} : { skip: (page - 1) * pageSize }),
        take: pageSize + 1, // one extra row tells us whether a next page exists
      }),
      this.prisma.product.count({ where: { AND: and.slice(0, after ? -1 : undefined) } }),
    ]);
    const hasMore = rows.length > pageSize;
    const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
    const last = pageRows[pageRows.length - 1];
    return {
      data: pageRows.map(toPublicListItem),
      meta: {
        page,
        pageSize,
        total,
        sort: q.sort ?? 'featured order (editorial, not a quality ranking)',
        nextCursor:
          hasMore && last && !q.sort
            ? encodeCursor({ sortOrder: last.sortOrder, name: last.name, id: last.id })
            : null,
      },
    };
  }

  async bySlugs(slugs: string[]): Promise<PublicProduct[]> {
    if (slugs.length === 1) {
      const one = await this.slugCache.getOrLoad(
        slugs[0]!,
        async () => (await this.bySlugsUncached(slugs))[0] ?? null,
      );
      return one ? [one] : [];
    }
    return this.bySlugsUncached(slugs);
  }

  private async bySlugsUncached(slugs: string[]) {
    const rows = await this.prisma.product.findMany({
      where: { AND: [await this.visibleWhere(), { slug: { in: slugs } }] },
      include: includeFor(new Date()),
    });
    return slugs.map((s) => rows.find((r) => r.slug === s)).filter((r): r is PublicProduct => !!r);
  }
}

@ApiTags('catalog')
@Public()
@Controller({ version: '1' })
export class CatalogController {
  constructor(
    private readonly q: CatalogQueries,
    private readonly figures: FigureService,
  ) {}

  /** Public catalog data is identical for every caller, so it is safe for CDN caching. */
  /** Active categories visible to the public (insurance only while distribution is enabled). */
  @Get('categories')
  async categories(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    return this.q.categories();
  }

  @Get('products')
  async list(@Query() q: PublicListQuery, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    return this.q.list(q);
  }

  @Get('products/:slug')
  async one(@Param('slug') slug: string, @Res({ passthrough: true }) res: Response) {
    const [p] = await this.q.bySlugs([slug]);
    if (!p) throw new NotFoundException();
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    // Quoted figures in copy ([[fig:...]]) render as the LIVE value, so a stored number can never be stale on a page.
    const live = await this.figures.live();
    const d = toPublic(p);
    const f = (t: string | null) => (t ? renderFigures(t, live) : t);
    return {
      data: {
        ...d,
        summary: f(d.summary),
        description: f(d.description),
        seo: { title: f(d.seo.title) ?? d.seo.title, description: f(d.seo.description) },
      },
    };
  }
}

class CompareDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(4)
  @ArrayUnique()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { each: true })
  slugs!: string[];
}

type RowFormat =
  | 'money'
  | 'bps'
  | 'months'
  | 'text'
  | 'number'
  | 'list'
  | 'percent'
  | 'days'
  | 'hours'
  | 'years'
  | 'boolean';
interface Row {
  key: string;
  label: string;
  group?: string;
  format: RowFormat;
  get: (p: PublicProduct) => unknown;
  /** Per-cell source/date when it differs from the product's own (e.g. CSR year and source). */
  src?: (p: PublicProduct) => { source: string | null; verifiedAt: Date | null } | null;
}
const nz = <T>(v: T[] | undefined | null): T[] | null => (v && v.length ? v : null);
const feeOf = (p: PublicProduct, kind: string): string | null => {
  const rows = p.loanFees.filter((f) => f.kind === kind);
  return rows.length ? rows.map(feeText).join('; ') : null;
};
const slabRange = (p: PublicProduct): string | null => {
  if (!p.rateSlabs.length) return null;
  const rs = p.rateSlabs.map((s) => s.rateBps);
  const n = p.rateSlabs.length;
  return `${n} rate ${n === 1 ? 'band' : 'bands'}, ${rateText(Math.min(...rs))} to ${rateText(Math.max(...rs))} by profile`;
};
const effectiveApr = (p: PublicProduct): number | null => {
  if (!p.loan) return null;
  const ill = buildCostIllustration(p.loan, toFeeInputs(p));
  return ill?.scenarios[0]?.effectiveAprBps ?? null;
};

const LOAN_ROWS: Row[] = [
  {
    key: 'rate_min',
    label: 'Interest rate (from)',
    group: 'Rate',
    format: 'bps',
    get: (p) => p.loan?.minRateBps,
  },
  {
    key: 'rate_max',
    label: 'Interest rate (to)',
    group: 'Rate',
    format: 'bps',
    get: (p) => p.loan?.maxRateBps,
  },
  {
    key: 'rate_type',
    label: 'Rate type',
    group: 'Rate',
    format: 'text',
    get: (p) => p.loan?.rateType,
  },
  {
    key: 'benchmark',
    label: 'Benchmark',
    group: 'Rate',
    format: 'text',
    get: (p) => p.loan?.benchmark,
  },
  {
    key: 'spread',
    label: 'Spread over benchmark',
    group: 'Rate',
    format: 'bps',
    get: (p) => p.loan?.spreadBps,
  },
  {
    key: 'apr',
    label: 'APR / total cost of credit',
    group: 'Rate',
    format: 'bps',
    get: (p) => p.loan?.aprBps,
  },
  {
    key: 'apr_min',
    label: 'APR (from)',
    group: 'Rate',
    format: 'bps',
    get: (p) => p.loan?.aprMinBps,
  },
  {
    key: 'apr_max',
    label: 'APR (to)',
    group: 'Rate',
    format: 'bps',
    get: (p) => p.loan?.aprMaxBps,
  },
  {
    key: 'effective_apr',
    label: 'Effective annual cost incl. fees (illustrative, sample loan)',
    group: 'Rate',
    format: 'bps',
    get: effectiveApr,
  },
  { key: 'slabs', label: 'Rate by profile', group: 'Rate', format: 'text', get: slabRange },
  {
    key: 'amount_min',
    label: 'Loan amount (from)',
    group: 'Amount and tenure',
    format: 'money',
    get: (p) => p.loan?.minAmountMinor,
  },
  {
    key: 'amount_max',
    label: 'Loan amount (to)',
    group: 'Amount and tenure',
    format: 'money',
    get: (p) => p.loan?.maxAmountMinor,
  },
  {
    key: 'tenure_min',
    label: 'Tenure (from)',
    group: 'Amount and tenure',
    format: 'months',
    get: (p) => p.loan?.minTenureMonths,
  },
  {
    key: 'tenure_max',
    label: 'Tenure (to)',
    group: 'Amount and tenure',
    format: 'months',
    get: (p) => p.loan?.maxTenureMonths,
  },
  {
    key: 'moratorium',
    label: 'Moratorium',
    group: 'Amount and tenure',
    format: 'months',
    get: (p) => p.loan?.moratoriumMonths,
  },
  {
    key: 'max_ltv',
    label: 'Maximum loan-to-value',
    group: 'Amount and tenure',
    format: 'bps',
    get: (p) => p.loan?.maxLtvBps,
  },
  {
    key: 'fee_min',
    label: 'Processing fee (from, summary)',
    group: 'Fees',
    format: 'bps',
    get: (p) => p.loan?.processingFeeBpsMin,
  },
  {
    key: 'fee_max',
    label: 'Processing fee (to, summary)',
    group: 'Fees',
    format: 'bps',
    get: (p) => p.loan?.processingFeeBpsMax,
  },
  {
    key: 'fee_processing',
    label: 'Processing fee (detail)',
    group: 'Fees',
    format: 'text',
    get: (p) => feeOf(p, 'PROCESSING'),
  },
  {
    key: 'fee_prepayment',
    label: 'Prepayment charge',
    group: 'Fees',
    format: 'text',
    get: (p) => feeOf(p, 'PREPAYMENT'),
  },
  {
    key: 'fee_foreclosure',
    label: 'Foreclosure charge',
    group: 'Fees',
    format: 'text',
    get: (p) => feeOf(p, 'FORECLOSURE'),
  },
  {
    key: 'fee_part_payment',
    label: 'Part-payment charge',
    group: 'Fees',
    format: 'text',
    get: (p) => feeOf(p, 'PART_PAYMENT'),
  },
  {
    key: 'fee_late',
    label: 'Late payment charge',
    group: 'Fees',
    format: 'text',
    get: (p) => feeOf(p, 'LATE_PAYMENT'),
  },
  {
    key: 'fee_bounce',
    label: 'Cheque / mandate bounce charge',
    group: 'Fees',
    format: 'text',
    get: (p) => feeOf(p, 'BOUNCE'),
  },
  {
    key: 'fee_other',
    label: 'Other fees',
    group: 'Fees',
    format: 'list',
    get: (p) =>
      nz(
        p.loanFees
          .filter(
            (f) =>
              ![
                'PROCESSING',
                'PREPAYMENT',
                'FORECLOSURE',
                'PART_PAYMENT',
                'LATE_PAYMENT',
                'BOUNCE',
              ].includes(f.kind),
          )
          .map((f) => `${f.label}: ${feeText(f)}${f.platformFee ? ' (platform fee)' : ''}`),
      ),
  },
  {
    key: 'other_charges',
    label: 'Other charges (text)',
    group: 'Fees',
    format: 'text',
    get: (p) => p.loan?.otherCharges,
  },
  {
    key: 'prepayment_policy',
    label: 'Prepayment policy',
    group: 'Fees',
    format: 'text',
    get: (p) => p.loan?.prepaymentPolicy,
  },
  {
    key: 'foreclosure_bps',
    label: 'Foreclosure charge (summary)',
    group: 'Fees',
    format: 'bps',
    get: (p) => p.loan?.foreclosureChargeBps,
  },
  {
    key: 'prepayment',
    label: 'Prepayment terms',
    group: 'Fees',
    format: 'text',
    get: (p) => p.loan?.prepaymentTerms,
  },
  {
    key: 'foreclosure',
    label: 'Foreclosure terms',
    group: 'Fees',
    format: 'text',
    get: (p) => p.loan?.foreclosureTerms,
  },
  {
    key: 'part_payment_rules',
    label: 'Part-payment rules',
    group: 'Fees',
    format: 'text',
    get: (p) => p.loan?.partPaymentRules,
  },
  {
    key: 'age_min',
    label: 'Minimum age',
    group: 'Eligibility',
    format: 'years',
    get: (p) => p.loan?.minAge,
  },
  {
    key: 'age_max',
    label: 'Maximum age',
    group: 'Eligibility',
    format: 'years',
    get: (p) => p.loan?.maxAge,
  },
  {
    key: 'age_maturity',
    label: 'Maximum age at maturity',
    group: 'Eligibility',
    format: 'years',
    get: (p) => p.loan?.maxAgeAtMaturity,
  },
  {
    key: 'min_income',
    label: 'Minimum monthly income',
    group: 'Eligibility',
    format: 'money',
    get: (p) => p.loan?.minMonthlyIncomeMinor,
  },
  {
    key: 'min_score',
    label: 'Minimum credit score',
    group: 'Eligibility',
    format: 'number',
    get: (p) => p.loan?.minCreditScore,
  },
  {
    key: 'work_exp',
    label: 'Minimum work experience',
    group: 'Eligibility',
    format: 'months',
    get: (p) => p.loan?.minWorkExperienceMonths,
  },
  {
    key: 'vintage',
    label: 'Minimum business vintage',
    group: 'Eligibility',
    format: 'months',
    get: (p) => p.loan?.minBusinessVintageMonths,
  },
  {
    key: 'turnover',
    label: 'Minimum annual turnover',
    group: 'Eligibility',
    format: 'money',
    get: (p) => p.loan?.minTurnoverMinor,
  },
  {
    key: 'employment',
    label: 'Employment types',
    group: 'Eligibility',
    format: 'list',
    get: (p) => nz(p.loan?.employmentTypes),
  },
  {
    key: 'employer_cat',
    label: 'Employer categories',
    group: 'Eligibility',
    format: 'list',
    get: (p) => nz(p.loan?.employerCategories),
  },
  {
    key: 'digital',
    label: 'Fully digital process',
    group: 'Process',
    format: 'boolean',
    get: (p) => p.loan?.digitalProcess,
  },
  {
    key: 'instant',
    label: 'Instant approval',
    group: 'Process',
    format: 'boolean',
    get: (p) => p.loan?.instant,
  },
  {
    key: 'pre_approved',
    label: 'Pre-approved offers',
    group: 'Process',
    format: 'boolean',
    get: (p) => p.loan?.preApprovedAvailable,
  },
  {
    key: 'tat',
    label: 'Expected decision time',
    group: 'Process',
    format: 'hours',
    get: (p) => p.loan?.expectedTatHours,
  },
  {
    key: 'disbursal',
    label: 'Disbursal time',
    group: 'Process',
    format: 'hours',
    get: (p) => p.loan?.disbursalHours,
  },
  {
    key: 'top_up',
    label: 'Top-up available',
    group: 'Process',
    format: 'boolean',
    get: (p) => p.loan?.topUpAvailable,
  },
  {
    key: 'bt',
    label: 'Balance transfer accepted',
    group: 'Process',
    format: 'boolean',
    get: (p) => p.loan?.balanceTransferEligible,
  },
  {
    key: 'kfs',
    label: 'Key Fact Statement published',
    group: 'Disclosures',
    format: 'boolean',
    get: (p) => (p.loan ? p.loan.kfsUrl !== null : null),
  },
];
const csrSrc = (p: PublicProduct) =>
  p.insurance?.csrSource
    ? {
        source: `${p.insurance.csrSource}${p.insurance.csrYear ? ` (FY ${p.insurance.csrYear}-${String((p.insurance.csrYear + 1) % 100).padStart(2, '0')})` : ''}`,
        verifiedAt: p.lastVerifiedAt,
      }
    : null;
const INS_ROWS: Row[] = [
  { key: 'uin', label: 'IRDAI UIN', group: 'Plan', format: 'text', get: (p) => p.insurance?.uin },
  {
    key: 'cover_min',
    label: 'Cover (from)',
    group: 'Plan',
    format: 'money',
    get: (p) => p.insurance?.minCoverMinor,
  },
  {
    key: 'cover_max',
    label: 'Cover (to)',
    group: 'Plan',
    format: 'money',
    get: (p) => p.insurance?.maxCoverMinor,
  },
  {
    key: 'entry_age_min',
    label: 'Entry age (from)',
    group: 'Plan',
    format: 'years',
    get: (p) => p.insurance?.minEntryAge,
  },
  {
    key: 'entry_age_max',
    label: 'Entry age (to)',
    group: 'Plan',
    format: 'years',
    get: (p) => p.insurance?.maxEntryAge,
  },
  {
    key: 'term_min',
    label: 'Policy term (from)',
    group: 'Plan',
    format: 'years',
    get: (p) => p.insurance?.minTermYears,
  },
  {
    key: 'term_max',
    label: 'Policy term (to)',
    group: 'Plan',
    format: 'years',
    get: (p) => p.insurance?.maxTermYears,
  },
  {
    key: 'ppt',
    label: 'Premium payment terms (years)',
    group: 'Plan',
    format: 'list',
    get: (p) => nz(p.insurance?.premiumPaymentTerms.map(String)),
  },
  {
    key: 'payout',
    label: 'Payout options',
    group: 'Plan',
    format: 'list',
    get: (p) => nz(p.insurance?.payoutOptions),
  },
  {
    key: 'smoker',
    label: 'Smoker / non-smoker rates differ',
    group: 'Plan',
    format: 'boolean',
    get: (p) => p.insurance?.smokerDifferentiated,
  },
  {
    key: 'trip_type',
    label: 'Trip type',
    group: 'Plan',
    format: 'text',
    get: (p) => p.insurance?.tripType,
  },
  {
    key: 'geography',
    label: 'Geography covered',
    group: 'Plan',
    format: 'list',
    get: (p) => nz(p.insurance?.geography),
  },
  {
    key: 'premium_from',
    label: 'Indicative premium from (not a quote)',
    group: 'Premium',
    format: 'money',
    get: (p) => p.insurance?.premiumFromMinor,
    src: (p) =>
      p.insurance?.premiumSource
        ? { source: p.insurance.premiumSource, verifiedAt: p.insurance.premiumAsOf }
        : null,
  },
  {
    key: 'csr',
    label: 'Claim settlement ratio (plan)',
    group: 'Claims record',
    format: 'bps',
    get: (p) => p.insurance?.claimSettlementRatioBps,
    src: csrSrc,
  },
  {
    key: 'csr_insurer',
    label: 'Claim settlement ratio (insurer, latest on file)',
    group: 'Claims record',
    format: 'text',
    get: (p) => {
      const s = p.partner.insurerStats.find((x) => x.csrIndividualBps !== null);
      return s
        ? `${rateText(s.csrIndividualBps!)} (FY ${s.year}-${String((s.year + 1) % 100).padStart(2, '0')}, ${s.source})`
        : null;
    },
  },
  {
    key: 'icr',
    label: 'Incurred claim ratio',
    group: 'Claims record',
    format: 'bps',
    get: (p) => p.insurance?.incurredClaimRatioBps,
    src: csrSrc,
  },
  {
    key: 'solvency',
    label: 'Solvency ratio',
    group: 'Claims record',
    format: 'bps',
    get: (p) => p.insurance?.solvencyRatioBps,
    src: csrSrc,
  },
  {
    key: 'network_hosp',
    label: 'Network hospitals (cashless)',
    group: 'Network',
    format: 'number',
    get: (p) => p.insurance?.networkHospitalCount,
  },
  {
    key: 'network_garage',
    label: 'Network garages (cashless)',
    group: 'Network',
    format: 'number',
    get: (p) => p.insurance?.networkGarageCount,
  },
  {
    key: 'waiting',
    label: 'Waiting period',
    group: 'Benefits',
    format: 'days',
    get: (p) => p.insurance?.waitingPeriodDays,
  },
  {
    key: 'copay',
    label: 'Co-payment',
    group: 'Benefits',
    format: 'percent',
    get: (p) => p.insurance?.copayPercent,
  },
  {
    key: 'deductible',
    label: 'Deductible',
    group: 'Benefits',
    format: 'money',
    get: (p) => p.insurance?.deductibleMinor,
  },
  {
    key: 'room_rent',
    label: 'Room rent limit',
    group: 'Benefits',
    format: 'text',
    get: (p) => p.insurance?.roomRentLimit ?? p.insurance?.roomRentLimitText,
  },
  {
    key: 'pre_hosp',
    label: 'Pre-hospitalisation',
    group: 'Benefits',
    format: 'days',
    get: (p) => p.insurance?.preHospDays,
  },
  {
    key: 'post_hosp',
    label: 'Post-hospitalisation',
    group: 'Benefits',
    format: 'days',
    get: (p) => p.insurance?.postHospDays,
  },
  {
    key: 'day_care',
    label: 'Day-care procedures',
    group: 'Benefits',
    format: 'number',
    get: (p) => p.insurance?.dayCareCount,
  },
  {
    key: 'restoration',
    label: 'Restoration of sum insured',
    group: 'Benefits',
    format: 'boolean',
    get: (p) => p.insurance?.restorationBenefit,
  },
  {
    key: 'ncb_health',
    label: 'No-claim bonus',
    group: 'Benefits',
    format: 'bps',
    get: (p) => p.insurance?.noClaimBonusBps,
  },
  {
    key: 'ayush',
    label: 'AYUSH covered',
    group: 'Benefits',
    format: 'boolean',
    get: (p) => p.insurance?.ayushCovered,
  },
  {
    key: 'opd',
    label: 'OPD covered',
    group: 'Benefits',
    format: 'boolean',
    get: (p) => p.insurance?.opdCovered,
  },
  {
    key: 'maternity',
    label: 'Maternity covered',
    group: 'Benefits',
    format: 'boolean',
    get: (p) => p.insurance?.maternityCovered,
  },
  {
    key: 'ncb_motor',
    label: 'No-claim bonus (NCB)',
    group: 'Benefits',
    format: 'bps',
    get: (p) => p.insurance?.ncbBps,
  },
  {
    key: 'zero_dep',
    label: 'Zero depreciation',
    group: 'Benefits',
    format: 'boolean',
    get: (p) => p.insurance?.zeroDepAvailable,
  },
  {
    key: 'idv_min',
    label: 'IDV (from)',
    group: 'Benefits',
    format: 'money',
    get: (p) => p.insurance?.idvMinMinor,
  },
  {
    key: 'idv_max',
    label: 'IDV (to)',
    group: 'Benefits',
    format: 'money',
    get: (p) => p.insurance?.idvMaxMinor,
  },
  {
    key: 'lifelong',
    label: 'Lifelong renewal',
    group: 'Renewal',
    format: 'boolean',
    get: (p) => p.insurance?.lifelongRenewal,
  },
  {
    key: 'free_look',
    label: 'Free-look period',
    group: 'Renewal',
    format: 'days',
    get: (p) => p.insurance?.freeLookDays,
  },
  {
    key: 'riders',
    label: 'Riders',
    group: 'Riders and add-ons',
    format: 'list',
    get: (p) => nz(p.riders.map((r) => `${r.label}${r.optional ? ' (optional)' : ''}`)),
  },
  {
    key: 'add_ons',
    label: 'Add-ons',
    group: 'Riders and add-ons',
    format: 'list',
    get: (p) => {
      const a = p.insurance?.addOns;
      if (!Array.isArray(a)) return null;
      const names = a
        .map((x) =>
          x && typeof x === 'object'
            ? ((x as Record<string, unknown>).label ?? (x as Record<string, unknown>).name)
            : x,
        )
        .filter((x): x is string => typeof x === 'string');
      return nz(names);
    },
  },
  {
    key: 'exclusions',
    label: 'Exclusions',
    group: 'Terms',
    format: 'list',
    get: (p) => nz(p.insurance?.exclusions),
  },
  {
    key: 'renewal',
    label: 'Renewal terms',
    group: 'Terms',
    format: 'text',
    get: (p) => p.insurance?.renewalTerms,
  },
  {
    key: 'claim',
    label: 'Claim process',
    group: 'Terms',
    format: 'text',
    get: (p) => p.insurance?.claimProcess,
  },
];

const FORMAT_FOR_TYPE: Record<string, RowFormat> = {
  money: 'money',
  percent: 'bps',
  int: 'number',
  bool: 'boolean',
  list: 'list',
  intlist: 'list',
  enum: 'text',
  text: 'text',
  textarea: 'text',
  url: 'text',
  date: 'text',
};
const UNIT_FORMAT: Record<string, RowFormat> = {
  months: 'months',
  days: 'days',
  years: 'years',
  hours: 'hours',
};

@ApiTags('comparisons')
@Public()
@Controller({ path: 'comparisons', version: '1' })
export class ComparisonsController {
  constructor(private readonly q: CatalogQueries) {}

  /**
   * Side-by-side, like-for-like only. Missing data is `null`/`available:false`, never zero.
   * No ranking or "best" label is produced.
   */
  @Post()
  @HttpCode(200)
  async compare(@Body() dto: CompareDto) {
    const found = await this.q.bySlugs(dto.slugs);
    if (found.length !== dto.slugs.length)
      throw new NotFoundException('One or more products are not available for comparison');
    const catIds = new Set(found.map((p) => p.categoryId));
    if (catIds.size !== 1)
      throw new BadRequestException('Only products in the same category can be compared');
    const first = found[0]!;
    const vertical = first.category.vertical;
    const baseRows = vertical === 'LOAN' ? LOAN_ROWS : vertical === 'INSURANCE' ? INS_ROWS : [];
    // Category-specific rows come from the same field metadata the admin form uses.
    const detailRows: Row[] = [];
    if (vertical === 'LOAN' || vertical === 'INSURANCE') {
      const schema = describeCategory(first.category.key, vertical);
      const details = schema.sections.find((s) => s.target === 'categoryDetails');
      for (const d of details?.fields ?? []) {
        const read = (p: PublicProduct): unknown => {
          const cd = (
            vertical === 'LOAN' ? p.loan?.categoryDetails : p.insurance?.categoryDetails
          ) as Record<string, unknown> | null | undefined;
          const v = cd?.[d.key];
          if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) return null;
          return Array.isArray(v) ? v.map(String) : v;
        };
        detailRows.push({
          key: `detail_${d.key}`,
          label: d.label,
          group: 'Category specifics',
          format: (d.unit && UNIT_FORMAT[d.unit]) || FORMAT_FOR_TYPE[d.type] || 'text',
          get: read,
        });
      }
    }
    const rows = [...baseRows, ...detailRows];
    const value = (v: unknown) => (typeof v === 'bigint' ? v.toString() : v);
    const extraKeys = [...new Set(found.flatMap((p) => p.attributes.map((a) => a.key)))];
    const cells = (r: Row) =>
      found.map((p) => {
        const v = r.get(p);
        const available = v !== null && v !== undefined;
        const s = available ? r.src?.(p) : null;
        return {
          slug: p.slug,
          available,
          value: available ? value(v) : null,
          source: s ? s.source : p.dataSource,
          verifiedAt: s ? s.verifiedAt : p.lastVerifiedAt,
        };
      });
    return {
      data: {
        category: first.category.key,
        vertical,
        products: found.map((p) => ({
          slug: p.slug,
          name: p.name,
          provider: p.partner.displayName,
          providerLogoUrl: p.partner.logoMediaId ? `/api/v1/media/${p.partner.logoMediaId}` : null,
          freshness: freshness(p.lastVerifiedAt),
        })),
        rows: [
          ...rows.map((r) => ({
            key: r.key,
            label: r.label,
            group: r.group ?? null,
            format: r.format,
            cells: cells(r),
          })),
          ...extraKeys.map((k) => ({
            key: `attr_${k}`,
            label: k,
            group: 'Other attributes',
            format: 'text',
            cells: found.map((p) => {
              const a = p.attributes.find((x) => x.key === k);
              const v = a
                ? a.valueNum !== null
                  ? Number(a.valueNum)
                  : (a.valueText ?? a.valueBool)
                : null;
              return {
                slug: p.slug,
                available: v !== null && v !== undefined,
                value: v ?? null,
                source: a?.source ?? p.dataSource,
                verifiedAt: a?.verifiedAt ?? p.lastVerifiedAt,
              };
            }),
          })),
        ],
        ranking:
          'Not applied. Products are shown in the order requested; no product is declared best.',
        notice:
          'Values are supplied by providers and may change. "available: false" means the provider has not supplied that value, not that it is zero.',
      },
    };
  }
}
