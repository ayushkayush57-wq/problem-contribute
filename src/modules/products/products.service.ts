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
import {
  CreateProductDto,
  InsuranceDetailsDto,
  LoanDetailsDto,
  UpdateProductDto,
} from './products.dto';

interface Ctx {
  ip?: string;
  requestId?: string;
}
const big = (n: number | undefined | null): bigint | null =>
  n === undefined || n === null ? null : BigInt(n);

const loanData = (d: LoanDetailsDto): Prisma.LoanProductDetailsCreateWithoutProductInput => ({
  loanType: d.loanType,
  minAmountMinor: big(d.minAmountMinor),
  maxAmountMinor: big(d.maxAmountMinor),
  minRateBps: d.minRateBps ?? null,
  maxRateBps: d.maxRateBps ?? null,
  aprBps: d.aprBps ?? null,
  minTenureMonths: d.minTenureMonths ?? null,
  maxTenureMonths: d.maxTenureMonths ?? null,
  processingFeeBpsMin: d.processingFeeBpsMin ?? null,
  processingFeeBpsMax: d.processingFeeBpsMax ?? null,
  otherCharges: d.otherCharges ?? null,
  minAge: d.minAge ?? null,
  maxAge: d.maxAge ?? null,
  employmentTypes: d.employmentTypes ?? [],
  minMonthlyIncomeMinor: big(d.minMonthlyIncomeMinor),
  supportedCities: d.supportedCities ?? [],
  repaymentFrequency: d.repaymentFrequency ?? null,
  prepaymentTerms: d.prepaymentTerms ?? null,
  foreclosureTerms: d.foreclosureTerms ?? null,
  eligibilityNotes: d.eligibilityNotes ?? null,
  extra: (d.extra ?? {}) as Prisma.InputJsonValue,
});
const insData = (
  d: InsuranceDetailsDto,
): Prisma.InsuranceProductDetailsCreateWithoutProductInput => ({
  policyType: d.policyType,
  minCoverMinor: big(d.minCoverMinor),
  maxCoverMinor: big(d.maxCoverMinor),
  minEntryAge: d.minEntryAge ?? null,
  maxEntryAge: d.maxEntryAge ?? null,
  minTermYears: d.minTermYears ?? null,
  maxTermYears: d.maxTermYears ?? null,
  premiumFrequencies: d.premiumFrequencies ?? [],
  premiumNote: d.premiumNote ?? null,
  waitingPeriodDays: d.waitingPeriodDays ?? null,
  copayPercent: d.copayPercent ?? null,
  deductibleMinor: big(d.deductibleMinor),
  roomRentLimit: d.roomRentLimit ?? null,
  exclusions: d.exclusions ?? [],
  addOns: (d.addOns ?? []) as Prisma.InputJsonValue,
  claimProcess: d.claimProcess ?? null,
  renewalTerms: d.renewalTerms ?? null,
  extra: (d.extra ?? {}) as Prisma.InputJsonValue,
});

const FULL = {
  loan: true,
  insurance: true,
  attributes: true,
  category: true,
  partner: { select: { id: true, publicId: true, displayName: true, type: true, status: true } },
} as const;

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
    await this.validateRefs(dto.categoryId, dto.partnerId, dto);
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
          ...(dto.loan ? { loan: { create: loanData(dto.loan) } } : {}),
          ...(dto.insurance ? { insurance: { create: insData(dto.insurance) } } : {}),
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
      await tx.productRevision.create({
        data: {
          productId: p.id,
          version: 1,
          snapshot: this.snapshot(p),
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
      return p;
    });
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
    await this.validateRefs(cur.categoryId, cur.partnerId, {
      loan: dto.loan ?? cur.loan,
      insurance: dto.insurance ?? cur.insurance,
    });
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
      if (dto.loan)
        await tx.loanProductDetails.upsert({
          where: { productId: id },
          update: loanData(dto.loan),
          create: { ...loanData(dto.loan), product: { connect: { id } } },
        });
      if (dto.insurance)
        await tx.insuranceProductDetails.upsert({
          where: { productId: id },
          update: insData(dto.insurance),
          create: { ...insData(dto.insurance), product: { connect: { id } } },
        });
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

  /** Every rule here is re-checked at actual publication time, including for scheduled publishes. */
  private async assertPublishable(id: string): Promise<void> {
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
    if (
      p.category.vertical === 'LOAN' &&
      !(p.loan && (p.loan.maxAmountMinor !== null || p.loan.minRateBps !== null))
    )
      problems.push('loan details need an amount or rate');
    if (p.category.vertical === 'INSURANCE') {
      if (!(await this.settings.get<boolean>('compliance.insurance_distribution_enabled')))
        problems.push('insurance distribution is not enabled (compliance switch)');
      if (!p.insurance || p.insurance.exclusions.length === 0)
        problems.push('insurance products must list exclusions');
    }
    if (problems.length)
      throw new BadRequestException({ message: 'Product cannot be published', problems });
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
    const r = await this.prisma.product.updateMany({
      where: { id, status: 'IN_REVIEW' },
      data: { status: 'PUBLISHED', publishedAt: new Date(), publishAt: null },
    });
    if (r.count !== 1) throw new ConflictException('Product changed concurrently');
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
      await tx.productRevision.create({
        data: {
          productId: p.id,
          version: 1,
          snapshot: this.snapshot(p),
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
      return p;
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

  revisions(productId: string) {
    return this.prisma.productRevision.findMany({
      where: { productId },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, changedBy: true, reason: true, createdAt: true },
    });
  }
}
