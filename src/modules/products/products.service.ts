import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { omit, publicId, slugify } from '../../common/utils/ids';
import { Prisma, ProductStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import { buildCostIllustration, FeeInput } from './cost-illustration';
import { missingRequired, resolveSchemaKey, validateCategoryDetails } from './category-schemas';
import { assertRanges, feeRows, insData, loanData, riderRows, slabRows } from './product-mapping';
import { CreateProductDto, InsurerStatDto, UpdateProductDto } from './products.dto';
import { activateDraftSlabs, snapshotRates } from './rate-slabs';

interface Ctx {
  ip?: string;
  requestId?: string;
}

export const FULL_PRODUCT_INCLUDE = {
  loan: true,
  insurance: true,
  attributes: true,
  category: true,
  loanFees: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
  rateSlabs: { orderBy: [{ version: 'desc' }, { effectiveFrom: 'asc' }] },
  riders: { orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }] },
  eligibilityRules: { orderBy: { version: 'desc' } },
  partner: { select: { id: true, publicId: true, displayName: true, type: true, status: true } },
} satisfies Prisma.ProductInclude;
const FULL = FULL_PRODUCT_INCLUDE;

@Injectable()
export class ProductsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly jobs: JobsService,
    private readonly catalogEvents: CatalogEvents,
  ) {}

  onModuleInit(): void {
    // Scheduled publication: re-runs every publish rule at the scheduled time.
    this.jobs.register<{ productId: string; approvedBy: string }>('product.publish', async (p) => {
      const prod = await this.prisma.product.findUnique({ where: { id: p.productId } });
      if (!prod || prod.status !== 'IN_REVIEW' || !prod.publishAt) return; // cancelled / already handled (idempotent)
      await this.doPublish(p.productId, p.approvedBy, {});
    });
  }

  private snapshot(p: Prisma.ProductGetPayload<{ include: typeof FULL }>): Prisma.InputJsonValue {
    return JSON.parse(
      JSON.stringify(p, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
    ) as Prisma.InputJsonValue;
  }

  private async validateRefs(
    categoryId: string,
    partnerId: string,
    dto: { loan?: unknown; insurance?: unknown },
  ) {
    const [cat, partner] = await Promise.all([
      this.prisma.productCategory.findUnique({ where: { id: categoryId } }),
      this.prisma.partner.findUnique({ where: { id: partnerId } }),
    ]);
    if (!cat || !cat.active) throw new BadRequestException('Unknown or inactive category');
    if (!partner) throw new BadRequestException('Unknown partner');
    if (cat.vertical === 'LOAN') {
      if (!dto.loan || dto.insurance)
        throw new BadRequestException('Loan products need `loan` details only');
      if (!['LENDER', 'DISTRIBUTOR'].includes(partner.type))
        throw new BadRequestException('Loan products need a LENDER or DISTRIBUTOR partner');
    } else if (cat.vertical === 'INSURANCE') {
      if (!dto.insurance || dto.loan)
        throw new BadRequestException('Insurance products need `insurance` details only');
      if (!['INSURER', 'DISTRIBUTOR'].includes(partner.type))
        throw new BadRequestException('Insurance products need an INSURER or DISTRIBUTOR partner');
    }
    return cat;
  }

  private async uniqueSlug(base: string): Promise<string> {
    const root = slugify(base) || 'product';
    for (let i = 0; i < 20; i++) {
      const s = i === 0 ? root : `${root}-${i + 1}`;
      if (!(await this.prisma.product.findUnique({ where: { slug: s }, select: { id: true } })))
        return s;
    }
    return `${root}-${publicId('x', 6)}`;
  }

  async create(dto: CreateProductDto, actor: string, ctx: Ctx) {
    const cat = await this.validateRefs(dto.categoryId, dto.partnerId, dto);
    const details = this.detailsFor(cat, dto.loan ?? dto.insurance);
    assertRanges(dto);
    if (dto.slug && (await this.prisma.product.findUnique({ where: { slug: dto.slug } })))
      throw new ConflictException('Slug already in use');
    const slug = dto.slug ?? (await this.uniqueSlug(dto.name));
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.product.create({
        data: {
          publicId: publicId('prd'),
          slug,
          name: dto.name,
          summary: dto.summary,
          description: dto.description,
          benefits: dto.benefits ?? [],
          sortOrder: dto.sortOrder ?? 0,
          dataSource: dto.dataSource,
          lastVerifiedAt: dto.lastVerifiedAt,
          metaTitle: dto.metaTitle,
          metaDescription: dto.metaDescription,
          faqs: (dto.faqs ?? []).map((f) => ({ q: f.q, a: f.a })),
          disclaimers: dto.disclaimers ?? [],
          documentsRequired: dto.documentsRequired ?? [],
          partnerApplyUrl: dto.partnerApplyUrl,
          createdBy: actor,
          updatedBy: actor,
          category: { connect: { id: dto.categoryId } },
          partner: { connect: { id: dto.partnerId } },
          ...(dto.loan ? { loan: { create: loanData(dto.loan, details) } } : {}),
          ...(dto.insurance ? { insurance: { create: insData(dto.insurance, details) } } : {}),
          attributes: {
            create: (dto.attributes ?? []).map((a) => ({
              key: a.key,
              valueNum: a.valueNum,
              valueText: a.valueText,
              valueBool: a.valueBool,
              unit: a.unit,
              source: a.source,
              verifiedAt: a.verifiedAt,
            })),
          },
        },
        include: FULL,
      });
      const extras = await this.writeChildren(tx, p.id, dto, actor, true);
      const full = extras
        ? await tx.product.findUniqueOrThrow({ where: { id: p.id }, include: FULL })
        : p;
      await tx.productRevision.create({
        data: {
          productId: p.id,
          version: 1,
          snapshot: this.snapshot(full),
          changedBy: actor,
          reason: 'created',
        },
      });
      await this.audit.record(
        {
          actorId: actor,
          action: 'product.created',
          entityType: 'product',
          entityId: p.id,
          metadata: { slug },
          ...ctx,
        },
        tx,
      );
      return full;
    });
  }

  /** Validates `categoryDetails` against the category's typed schema (400 with readable messages). */
  private detailsFor(
    cat: { key: string; vertical: string },
    d: { categoryDetails?: Record<string, unknown> } | undefined,
  ): Record<string, unknown> {
    const r = validateCategoryDetails(cat.key, cat.vertical, d?.categoryDetails);
    if (!r.ok)
      throw new BadRequestException({ message: 'Invalid category details', problems: r.errors });
    return r.value;
  }

  /** Fees, rider and slab rows. Returns true when anything was written. */
  private async writeChildren(
    tx: Prisma.TransactionClient,
    id: string,
    dto: Pick<UpdateProductDto, 'fees' | 'riders' | 'rateSlabs'>,
    actor: string,
    isNew: boolean,
  ): Promise<boolean> {
    let wrote = false;
    if (dto.fees) {
      if (!isNew) await tx.loanProductFee.deleteMany({ where: { productId: id } });
      await tx.loanProductFee.createMany({ data: feeRows(id, dto.fees) });
      wrote = true;
    }
    if (dto.riders) {
      if (!isNew) await tx.insuranceRider.deleteMany({ where: { productId: id } });
      await tx.insuranceRider.createMany({ data: riderRows(id, dto.riders) });
      wrote = true;
    }
    if (dto.rateSlabs) {
      // Only the DRAFT version is editable; ACTIVE/RETIRED versions are history.
      if (!isNew) await tx.loanRateSlab.deleteMany({ where: { productId: id, status: 'DRAFT' } });
      const last = await tx.loanRateSlab.aggregate({
        where: { productId: id },
        _max: { version: true },
      });
      await tx.loanRateSlab.createMany({
        data: slabRows(id, (last._max.version ?? 0) + 1, dto.rateSlabs, actor),
      });
      wrote = true;
    }
    return wrote;
  }

  async get(id: string) {
    const p = await this.prisma.product.findUnique({ where: { id }, include: FULL });
    if (!p) throw new NotFoundException();
    return p;
  }

  async update(id: string, dto: UpdateProductDto, actor: string, ctx: Ctx) {
    const cur = await this.get(id);
    if (cur.status !== 'DRAFT' && cur.status !== 'IN_REVIEW')
      throw new ConflictException(
        `Product is ${cur.status}; call /revise to edit a published product`,
      );
    const cat = await this.validateRefs(cur.categoryId, cur.partnerId, {
      loan: dto.loan ?? cur.loan,
      insurance: dto.insurance ?? cur.insurance,
    });
    if ((dto.fees || dto.rateSlabs) && cat.vertical !== 'LOAN')
      throw new BadRequestException('Fees and rate slabs apply to loan products only');
    if (dto.riders && cat.vertical !== 'INSURANCE')
      throw new BadRequestException('Riders apply to insurance products only');
    assertRanges(dto);
    if (
      dto.slug &&
      dto.slug !== cur.slug &&
      (await this.prisma.product.findUnique({ where: { slug: dto.slug } }))
    )
      throw new ConflictException('Slug already in use');
    return this.prisma.$transaction(async (tx) => {
      const version = cur.version + 1;
      await tx.product.update({
        where: { id },
        data: {
          slug: dto.slug,
          name: dto.name,
          summary: dto.summary,
          description: dto.description,
          benefits: dto.benefits,
          sortOrder: dto.sortOrder,
          dataSource: dto.dataSource,
          lastVerifiedAt: dto.lastVerifiedAt,
          metaTitle: dto.metaTitle,
          metaDescription: dto.metaDescription,
          faqs: dto.faqs?.map((f) => ({ q: f.q, a: f.a })),
          disclaimers: dto.disclaimers,
          documentsRequired: dto.documentsRequired,
          partnerApplyUrl: dto.partnerApplyUrl,
          updatedBy: actor,
          version,
          // any edit sends an in-review product back to draft so it must be re-reviewed
          status: 'DRAFT',
          submittedBy: null,
          publishAt: null,
        },
      });
      if (dto.loan) {
        const d = loanData(dto.loan, this.detailsFor(cat, dto.loan));
        await tx.loanProductDetails.upsert({
          where: { productId: id },
          update: d,
          create: { ...d, product: { connect: { id } } },
        });
      }
      if (dto.insurance) {
        const d = insData(dto.insurance, this.detailsFor(cat, dto.insurance));
        await tx.insuranceProductDetails.upsert({
          where: { productId: id },
          update: d,
          create: { ...d, product: { connect: { id } } },
        });
      }
      await this.writeChildren(tx, id, dto, actor, false);
      if (dto.attributes) {
        await tx.productAttribute.deleteMany({ where: { productId: id } });
        await tx.productAttribute.createMany({
          data: dto.attributes.map((a) => ({
            productId: id,
            key: a.key,
            valueNum: a.valueNum,
            valueText: a.valueText,
            valueBool: a.valueBool,
            unit: a.unit,
            source: a.source,
            verifiedAt: a.verifiedAt,
          })),
        });
      }
      const fresh = await tx.product.findUniqueOrThrow({ where: { id }, include: FULL });
      await tx.productRevision.create({
        data: {
          productId: id,
          version,
          snapshot: this.snapshot(fresh),
          changedBy: actor,
          reason: 'edited',
        },
      });
      await this.audit.record(
        {
          actorId: actor,
          action: 'product.updated',
          entityType: 'product',
          entityId: id,
          metadata: { version },
          ...ctx,
        },
        tx,
      );
      return fresh;
    });
  }

  async submit(id: string, actor: string, ctx: Ctx) {
    const p = await this.get(id);
    if (p.status !== 'DRAFT') throw new ConflictException('Only drafts can be submitted');
    const r = await this.prisma.product.updateMany({
      where: { id, status: 'DRAFT' },
      data: { status: 'IN_REVIEW', submittedBy: actor },
    });
    if (r.count !== 1) throw new ConflictException('Product changed concurrently');
    await this.audit.record({
      actorId: actor,
      action: 'product.submitted',
      entityType: 'product',
      entityId: id,
      ...ctx,
    });
    return this.get(id);
  }

  /**
   * Publish readiness. Every rule here is re-checked at actual publication time, including for scheduled publishes.
   * Documented in docs/e1-catalog.md.
   */
  private async publishProblems(id: string): Promise<string[]> {
    const p = await this.get(id);
    const problems: string[] = [];
    if (p.partner.status !== 'APPROVED') problems.push('partner is not APPROVED');
    if (!p.dataSource) problems.push('dataSource is required');
    if (!p.lastVerifiedAt) problems.push('lastVerifiedAt is required');
    else {
      const maxAge = await this.settings.get<number>('catalog.max_data_age_days');
      if (Date.now() - p.lastVerifiedAt.getTime() > maxAge * 86_400_000)
        problems.push(`data older than ${maxAge} days; re-verify`);
    }
    if (p.disclaimers.length === 0) problems.push('at least one disclaimer is required');
    const schemaKey = resolveSchemaKey(p.category.key, p.category.vertical);
    if (p.category.vertical === 'LOAN') {
      const l = p.loan;
      if (!(l && (l.maxAmountMinor !== null || l.minRateBps !== null)))
        problems.push('loan details need an amount or rate');
      if (l) {
        if (p.loanFees.length > 0 && l.aprBps === null && l.aprMinBps === null)
          problems.push('APR (aprBps or aprMinBps) is required when fees are listed');
        const fees: FeeInput[] = p.loanFees.map((f) => ({
          kind: f.kind,
          label: f.label,
          flatMinor: f.flatMinor,
          percentBps: f.percentBps,
          minMinor: f.minMinor,
          maxMinor: f.maxMinor,
          gstApplicable: f.gstApplicable,
        }));
        if (!l.kfsUrl && !buildCostIllustration(l, fees))
          problems.push(
            'a Key Fact Statement URL (kfsUrl) or enough data for a cost illustration (a rate) is required',
          );
        if (l.rateType === 'FLOATING' && !l.benchmark)
          problems.push('floating-rate loans need the benchmark (e.g. RLLR, EBLR, MCLR)');
      }
      for (const m of missingRequired(
        p.category.key,
        'LOAN',
        (p.loan ?? {}) as Record<string, unknown>,
        (p.loan?.categoryDetails ?? {}) as Record<string, unknown>,
      ))
        if (m !== 'Loan type code') problems.push(`${m} is required for this category`);
    }
    if (p.category.vertical === 'INSURANCE') {
      const i = p.insurance;
      if (!(await this.settings.get<boolean>('compliance.insurance_distribution_enabled')))
        problems.push('insurance distribution is not enabled (compliance switch)');
      if (!i || i.exclusions.length === 0) problems.push('insurance products must list exclusions');
      if (i && (schemaKey === 'health' || schemaKey === 'term')) {
        if (!i.uin) problems.push('the IRDAI UIN is required for health and term plans');
        if (i.claimSettlementRatioBps !== null && (!i.csrSource || !i.csrYear))
          problems.push('a claim settlement ratio must carry its year and source');
      }
      if (i && i.premiumFromMinor !== null && (!i.premiumSource || !i.premiumAsOf))
        problems.push('an indicative premium needs its source and date');
      for (const m of missingRequired(
        p.category.key,
        'INSURANCE',
        (p.insurance ?? {}) as Record<string, unknown>,
        (p.insurance?.categoryDetails ?? {}) as Record<string, unknown>,
      ))
        if (m !== 'Policy type code') problems.push(`${m} is required for this category`);
    }
    return problems;
  }

  private async assertPublishable(id: string): Promise<void> {
    const problems = await this.publishProblems(id);
    if (problems.length)
      throw new BadRequestException({ message: 'Product cannot be published', problems });
  }

  /** Same rules as publish, without publishing: drives the admin checklist. */
  async readiness(id: string) {
    const problems = await this.publishProblems(id);
    return { ready: problems.length === 0, problems };
  }

  async publish(id: string, actor: string, publishAt: Date | undefined, ctx: Ctx) {
    const p = await this.get(id);
    if (p.status !== 'IN_REVIEW')
      throw new ConflictException('Only products in review can be published');
    if (p.submittedBy === actor)
      throw new ForbiddenException('The submitter cannot publish their own product');
    await this.assertPublishable(id);
    if (publishAt && publishAt.getTime() > Date.now() + 1000) {
      await this.prisma.product.update({ where: { id }, data: { publishAt } });
      await this.jobs.enqueue(
        'product.publish',
        { productId: id, approvedBy: actor },
        { runAt: publishAt, dedupeKey: id },
      );
      await this.audit.record({
        actorId: actor,
        action: 'product.publish_scheduled',
        entityType: 'product',
        entityId: id,
        metadata: { publishAt: publishAt.toISOString() },
        ...ctx,
      });
      return this.get(id);
    }
    return this.doPublish(id, actor, ctx);
  }

  private async doPublish(id: string, actor: string, ctx: Ctx) {
    await this.assertPublishable(id);
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.product.updateMany({
        where: { id, status: 'IN_REVIEW' },
        data: { status: 'PUBLISHED', publishedAt: new Date(), publishAt: null },
      });
      if (r.count !== 1) throw new ConflictException('Product changed concurrently');
      await activateDraftSlabs(tx, id, actor);
      await snapshotRates(tx, id, 'publish');
    });
    await this.audit.record({
      actorId: actor,
      action: 'product.published',
      entityType: 'product',
      entityId: id,
      ...ctx,
    });
    this.catalogEvents.changed();
    return this.get(id);
  }

  /** Withdraws a published product from public view and returns it to DRAFT for correction. */
  async revise(id: string, actor: string, ctx: Ctx) {
    const p = await this.get(id);
    if (p.status !== 'PUBLISHED' && p.status !== 'IN_REVIEW')
      throw new ConflictException('Nothing to revise');
    await this.prisma.product.update({
      where: { id },
      data: { status: 'DRAFT', submittedBy: null, publishAt: null },
    });
    await this.audit.record({
      actorId: actor,
      action: 'product.unpublished',
      entityType: 'product',
      entityId: id,
      ...ctx,
    });
    this.catalogEvents.changed();
    return this.get(id);
  }

  async setEnabled(id: string, enabled: boolean, actor: string, ctx: Ctx) {
    await this.get(id);
    await this.prisma.product.update({ where: { id }, data: { enabled, updatedBy: actor } });
    await this.audit.record({
      actorId: actor,
      action: enabled ? 'product.enabled' : 'product.disabled',
      entityType: 'product',
      entityId: id,
      ...ctx,
    });
    this.catalogEvents.changed();
    return this.get(id);
  }

  async archive(id: string, actor: string, ctx: Ctx) {
    await this.get(id);
    await this.prisma.product.update({
      where: { id },
      data: { status: 'ARCHIVED', publishAt: null, updatedBy: actor },
    });
    await this.audit.record({
      actorId: actor,
      action: 'product.archived',
      entityType: 'product',
      entityId: id,
      ...ctx,
    });
    this.catalogEvents.changed();
    return this.get(id);
  }

  async duplicate(id: string, actor: string, ctx: Ctx) {
    const s = await this.get(id);
    return this.prisma.$transaction(async (tx) => {
      const slug = await this.uniqueSlug(`${s.slug}-copy`);
      const p = await tx.product.create({
        data: {
          publicId: publicId('prd'),
          slug,
          name: `${s.name} (copy)`,
          summary: s.summary,
          description: s.description,
          benefits: s.benefits,
          sortOrder: s.sortOrder,
          dataSource: s.dataSource,
          lastVerifiedAt: s.lastVerifiedAt,
          metaTitle: s.metaTitle,
          metaDescription: s.metaDescription,
          faqs: s.faqs as Prisma.InputJsonValue,
          disclaimers: s.disclaimers,
          documentsRequired: s.documentsRequired,
          partnerApplyUrl: s.partnerApplyUrl,
          createdBy: actor,
          updatedBy: actor,
          category: { connect: { id: s.categoryId } },
          partner: { connect: { id: s.partnerId } },
          ...(s.loan
            ? {
                loan: {
                  create: omit(
                    s.loan,
                    'productId',
                  ) as Prisma.LoanProductDetailsCreateWithoutProductInput,
                },
              }
            : {}),
          ...(s.insurance
            ? {
                insurance: {
                  create: omit(
                    s.insurance,
                    'productId',
                  ) as Prisma.InsuranceProductDetailsCreateWithoutProductInput,
                },
              }
            : {}),
          attributes: {
            create: s.attributes.map((a) => ({
              key: a.key,
              valueNum: a.valueNum,
              valueText: a.valueText,
              valueBool: a.valueBool,
              unit: a.unit,
              source: a.source,
              verifiedAt: a.verifiedAt,
            })),
          },
        },
        include: FULL,
      });
      if (s.loanFees.length)
        await tx.loanProductFee.createMany({
          data: s.loanFees.map((f) => ({
            productId: p.id,
            kind: f.kind,
            label: f.label,
            flatMinor: f.flatMinor,
            percentBps: f.percentBps,
            minMinor: f.minMinor,
            maxMinor: f.maxMinor,
            gstApplicable: f.gstApplicable,
            appliesWhen: f.appliesWhen,
            platformFee: f.platformFee,
            sortOrder: f.sortOrder,
          })),
        });
      if (s.riders.length)
        await tx.insuranceRider.createMany({
          data: s.riders.map((r) => ({
            productId: p.id,
            key: r.key,
            label: r.label,
            description: r.description,
            optional: r.optional,
            premiumNote: r.premiumNote,
            sortOrder: r.sortOrder,
          })),
        });
      const liveSlabs = s.rateSlabs.filter((x) => x.status !== 'RETIRED');
      if (liveSlabs.length)
        await tx.loanRateSlab.createMany({
          data: liveSlabs.map((x) => ({
            productId: p.id,
            version: 1,
            status: 'DRAFT' as const,
            effectiveFrom: x.effectiveFrom,
            effectiveTo: x.effectiveTo,
            minScore: x.minScore,
            maxScore: x.maxScore,
            minIncomeMinor: x.minIncomeMinor,
            employerCategory: x.employerCategory,
            minLtvBps: x.minLtvBps,
            maxLtvBps: x.maxLtvBps,
            minAmountMinor: x.minAmountMinor,
            maxAmountMinor: x.maxAmountMinor,
            minTenureMonths: x.minTenureMonths,
            maxTenureMonths: x.maxTenureMonths,
            rateBps: x.rateBps,
            feeBps: x.feeBps,
            createdBy: actor,
          })),
        });
      const full = await tx.product.findUniqueOrThrow({ where: { id: p.id }, include: FULL });
      await tx.productRevision.create({
        data: {
          productId: p.id,
          version: 1,
          snapshot: this.snapshot(full),
          changedBy: actor,
          reason: `duplicated from ${s.slug}`,
        },
      });
      await this.audit.record(
        {
          actorId: actor,
          action: 'product.duplicated',
          entityType: 'product',
          entityId: p.id,
          metadata: { from: id },
          ...ctx,
        },
        tx,
      );
      return full;
    });
  }

  async list(q: {
    status?: ProductStatus;
    categoryId?: string;
    partnerId?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  }) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where: Prisma.ProductWhereInput = {
      status: q.status,
      categoryId: q.categoryId,
      partnerId: q.partnerId,
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' } } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: {
          category: { select: { key: true, vertical: true } },
          partner: { select: { displayName: true } },
        },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.product.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  // ── insurer-level statistics (CSR with year + source) ──
  async insurerStats(partnerId: string) {
    return this.prisma.insurerStats.findMany({
      where: { partnerId },
      orderBy: [{ year: 'desc' }, { source: 'asc' }],
    });
  }

  /** Upsert by (partner, year, source) so a re-entered figure replaces, not duplicates. */
  async upsertInsurerStat(partnerId: string, dto: InsurerStatDto, actor: string, ctx: Ctx) {
    const partner = await this.prisma.partner.findUnique({ where: { id: partnerId } });
    if (!partner) throw new NotFoundException('Unknown partner');
    if (!['INSURER', 'DISTRIBUTOR'].includes(partner.type))
      throw new BadRequestException('Insurer statistics apply to INSURER partners');
    const data = {
      csrIndividualBps: dto.csrIndividualBps ?? null,
      csrGroupBps: dto.csrGroupBps ?? null,
      icrBps: dto.icrBps ?? null,
      solvencyRatioBps: dto.solvencyRatioBps ?? null,
      sourceUrl: dto.sourceUrl ?? null,
      verifiedAt: dto.verifiedAt ?? null,
      verifiedBy: dto.verifiedAt ? actor : null,
    };
    const row = await this.prisma.insurerStats.upsert({
      where: { partnerId_year_source: { partnerId, year: dto.year, source: dto.source } },
      update: data,
      create: { partnerId, year: dto.year, source: dto.source, ...data },
    });
    await this.audit.record({
      actorId: actor,
      action: 'insurer_stats.upserted',
      entityType: 'partner',
      entityId: partnerId,
      metadata: { year: dto.year, source: dto.source },
      ...ctx,
    });
    this.catalogEvents.changed();
    return row;
  }

  async deleteInsurerStat(id: string, actor: string, ctx: Ctx) {
    const row = await this.prisma.insurerStats.findUnique({ where: { id } });
    if (!row) throw new NotFoundException();
    await this.prisma.insurerStats.delete({ where: { id } });
    await this.audit.record({
      actorId: actor,
      action: 'insurer_stats.deleted',
      entityType: 'partner',
      entityId: row.partnerId,
      metadata: { year: row.year, source: row.source },
      ...ctx,
    });
    this.catalogEvents.changed();
  }

  revisions(productId: string) {
    return this.prisma.productRevision.findMany({
      where: { productId },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, changedBy: true, reason: true, createdAt: true },
    });
  }
}
