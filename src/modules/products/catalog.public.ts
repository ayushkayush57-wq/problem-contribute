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
import { TtlCache } from '../../common/utils/ttl-cache';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Public } from '../../common/decorators/auth.decorators';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { PublicListQuery } from './products.dto';

type PublicProduct = Prisma.ProductGetPayload<{
  include: { loan: true; insurance: true; attributes: true; category: true; partner: true };
}>;
const INCLUDE = {
  loan: true,
  insurance: true,
  attributes: true,
  category: true,
  partner: true,
} as const;

/** Whitelisted public projection: no internal ids, notes, authorship or partner contacts. */
function toPublic(p: PublicProduct) {
  const { loan: l, insurance: i } = p;
  return {
    slug: p.slug,
    name: p.name,
    summary: p.summary,
    description: p.description,
    benefits: p.benefits,
    category: { key: p.category.key, name: p.category.name, vertical: p.category.vertical },
    provider: { id: p.partner.publicId, name: p.partner.displayName },
    faqs: p.faqs,
    disclaimers: p.disclaimers,
    documentsRequired: p.documentsRequired,
    seo: { title: p.metaTitle ?? p.name, description: p.metaDescription ?? p.summary },
    dataSource: p.dataSource,
    lastVerifiedAt: p.lastVerifiedAt,
    publishedAt: p.publishedAt,
    ...(l ? { loan: { ...l, productId: undefined } } : {}),
    ...(i ? { insurance: { ...i, productId: undefined } } : {}),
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

interface PublicCategories {
  data: {
    key: string;
    name: string;
    vertical: string;
    sortOrder: number;
    attributes: { key: string; label: string; unit: string | null; comparable: boolean }[];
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

@Injectable()
export class CatalogQueries {
  // Public data is identical for every caller, so a few seconds of in-process caching is safe and removes most read load.
  // Product/compliance changes clear it immediately in this process; other instances converge within TTL.
  private readonly listCache: TtlCache<{ data: ReturnType<typeof toPublic>[]; meta: object }>;
  private readonly catCache: TtlCache<PublicCategories>;
  private readonly slugCache: TtlCache<PublicProduct | null>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    events: CatalogEvents,
    @Inject(APP_ENV) env: Env,
  ) {
    this.listCache = new TtlCache(env.CATALOG_CACHE_TTL_MS);
    this.catCache = new TtlCache(env.CATALOG_CACHE_TTL_MS);
    this.slugCache = new TtlCache(env.CATALOG_CACHE_TTL_MS);
    events.onChange(() => {
      this.listCache.clear();
      this.slugCache.clear();
      this.catCache.clear();
    });
  }

  /** Visible = published + enabled + partner still approved + (insurance only while the compliance switch is on). */
  async visibleWhere(): Promise<Prisma.ProductWhereInput> {
    const ins = await this.settings.get<boolean>('compliance.insurance_distribution_enabled');
    return {
      status: 'PUBLISHED',
      enabled: true,
      partner: { status: 'APPROVED' },
      category: { active: true, ...(ins ? {} : { vertical: { not: 'INSURANCE' as const } }) },
    };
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
        productCount: byCat.get(c.id) ?? 0,
      })),
      meta: { insuranceEnabled },
    };
  }

  list(q: PublicListQuery) {
    return this.listCache.getOrLoad(JSON.stringify(q), () => this.listUncached(q));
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
    const where: Prisma.ProductWhereInput = { AND: and };
    const orderBy: Prisma.ProductOrderByWithRelationInput[] =
      q.sort === 'name'
        ? [{ name: 'asc' }]
        : q.sort === 'updated'
          ? [{ updatedAt: 'desc' }]
          : q.sort === 'rate_asc'
            ? [{ loan: { minRateBps: { sort: 'asc', nulls: 'last' } } }]
            : [{ sortOrder: 'asc' }, { name: 'asc' }];
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: INCLUDE,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.product.count({ where }),
    ]);
    return {
      data: rows.map(toPublic),
      meta: {
        page,
        pageSize,
        total,
        sort: q.sort ?? 'featured order (editorial, not a quality ranking)',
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
      include: INCLUDE,
    });
    return slugs.map((s) => rows.find((r) => r.slug === s)).filter((r): r is PublicProduct => !!r);
  }
}

@ApiTags('catalog')
@Public()
@Controller({ version: '1' })
export class CatalogController {
  constructor(private readonly q: CatalogQueries) {}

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
    return { data: toPublic(p) };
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

interface Row {
  key: string;
  label: string;
  unit?: string;
  format: 'money' | 'bps' | 'months' | 'text' | 'number' | 'list' | 'percent' | 'days';
  get: (p: PublicProduct) => unknown;
}
const LOAN_ROWS: Row[] = [
  { key: 'rate_min', label: 'Interest rate (from)', format: 'bps', get: (p) => p.loan?.minRateBps },
  { key: 'rate_max', label: 'Interest rate (to)', format: 'bps', get: (p) => p.loan?.maxRateBps },
  { key: 'apr', label: 'APR / total cost of credit', format: 'bps', get: (p) => p.loan?.aprBps },
  {
    key: 'amount_min',
    label: 'Loan amount (from)',
    format: 'money',
    get: (p) => p.loan?.minAmountMinor,
  },
  {
    key: 'amount_max',
    label: 'Loan amount (to)',
    format: 'money',
    get: (p) => p.loan?.maxAmountMinor,
  },
  {
    key: 'tenure_min',
    label: 'Tenure (from)',
    format: 'months',
    get: (p) => p.loan?.minTenureMonths,
  },
  {
    key: 'tenure_max',
    label: 'Tenure (to)',
    format: 'months',
    get: (p) => p.loan?.maxTenureMonths,
  },
  {
    key: 'fee_min',
    label: 'Processing fee (from)',
    format: 'bps',
    get: (p) => p.loan?.processingFeeBpsMin,
  },
  {
    key: 'fee_max',
    label: 'Processing fee (to)',
    format: 'bps',
    get: (p) => p.loan?.processingFeeBpsMax,
  },
  {
    key: 'other_charges',
    label: 'Other charges',
    format: 'text',
    get: (p) => p.loan?.otherCharges,
  },
  {
    key: 'min_income',
    label: 'Minimum monthly income',
    format: 'money',
    get: (p) => p.loan?.minMonthlyIncomeMinor,
  },
  {
    key: 'employment',
    label: 'Employment types',
    format: 'list',
    get: (p) => (p.loan?.employmentTypes.length ? p.loan.employmentTypes : null),
  },
  {
    key: 'prepayment',
    label: 'Prepayment terms',
    format: 'text',
    get: (p) => p.loan?.prepaymentTerms,
  },
  {
    key: 'foreclosure',
    label: 'Foreclosure terms',
    format: 'text',
    get: (p) => p.loan?.foreclosureTerms,
  },
];
const INS_ROWS: Row[] = [
  {
    key: 'cover_min',
    label: 'Cover (from)',
    format: 'money',
    get: (p) => p.insurance?.minCoverMinor,
  },
  {
    key: 'cover_max',
    label: 'Cover (to)',
    format: 'money',
    get: (p) => p.insurance?.maxCoverMinor,
  },
  {
    key: 'entry_age_min',
    label: 'Entry age (from)',
    format: 'number',
    get: (p) => p.insurance?.minEntryAge,
  },
  {
    key: 'entry_age_max',
    label: 'Entry age (to)',
    format: 'number',
    get: (p) => p.insurance?.maxEntryAge,
  },
  {
    key: 'waiting',
    label: 'Waiting period',
    format: 'days',
    get: (p) => p.insurance?.waitingPeriodDays,
  },
  { key: 'copay', label: 'Co-payment', format: 'percent', get: (p) => p.insurance?.copayPercent },
  {
    key: 'deductible',
    label: 'Deductible',
    format: 'money',
    get: (p) => p.insurance?.deductibleMinor,
  },
  {
    key: 'room_rent',
    label: 'Room rent limit',
    format: 'text',
    get: (p) => p.insurance?.roomRentLimit,
  },
  {
    key: 'exclusions',
    label: 'Exclusions',
    format: 'list',
    get: (p) => (p.insurance?.exclusions.length ? p.insurance.exclusions : null),
  },
  { key: 'renewal', label: 'Renewal terms', format: 'text', get: (p) => p.insurance?.renewalTerms },
  { key: 'claim', label: 'Claim process', format: 'text', get: (p) => p.insurance?.claimProcess },
];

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
    const vertical = found[0]!.category.vertical;
    const rows = vertical === 'LOAN' ? LOAN_ROWS : vertical === 'INSURANCE' ? INS_ROWS : [];
    const value = (v: unknown) => (typeof v === 'bigint' ? v.toString() : v);
    const extraKeys = [...new Set(found.flatMap((p) => p.attributes.map((a) => a.key)))];
    const cells = (get: (p: PublicProduct) => unknown) =>
      found.map((p) => {
        const v = get(p);
        const available = v !== null && v !== undefined;
        return {
          slug: p.slug,
          available,
          value: available ? value(v) : null,
          source: p.dataSource,
          verifiedAt: p.lastVerifiedAt,
        };
      });
    return {
      data: {
        category: found[0]!.category.key,
        products: found.map((p) => ({
          slug: p.slug,
          name: p.name,
          provider: p.partner.displayName,
        })),
        rows: [
          ...rows.map((r) => ({
            key: r.key,
            label: r.label,
            format: r.format,
            cells: cells(r.get),
          })),
          ...extraKeys.map((k) => ({
            key: `attr_${k}`,
            label: k,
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
