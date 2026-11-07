import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CryptoService } from '../../common/crypto/crypto.service';
import { CatalogEvents } from '../../common/hooks/hooks.module';
import { publicId } from '../../common/utils/ids';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { IntegrationMode, PartnerStatus, PartnerType, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';

interface Ctx {
  ip?: string;
  requestId?: string;
}

/** Allowed lifecycle moves. Approval additionally requires a different person from the submitter. */
const TRANSITIONS: Record<PartnerStatus, PartnerStatus[]> = {
  DRAFT: ['PENDING_REVIEW', 'ARCHIVED'],
  PENDING_REVIEW: ['APPROVED', 'REJECTED', 'DRAFT'],
  APPROVED: ['SUSPENDED', 'ARCHIVED'],
  SUSPENDED: ['APPROVED', 'ARCHIVED'],
  REJECTED: ['DRAFT', 'ARCHIVED'],
  ARCHIVED: [],
};

export const partnerView = {
  id: true,
  publicId: true,
  legalName: true,
  displayName: true,
  type: true,
  status: true,
  contactName: true,
  contactEmail: true,
  contactPhone: true,
  coverage: true,
  internalNotes: true,
  approvedAt: true,
  statusReason: true,
  createdAt: true,
  updatedAt: true,
  logoMediaId: true,
  lenderKind: true,
  rbiLicenceNo: true,
  irdaiRegNo: true,
  description: true,
  websiteUrl: true,
  cities: true,
  grievanceOfficerName: true,
  grievanceOfficerEmail: true,
  grievanceOfficerPhone: true,
  customerCarePhone: true,
  customerCareEmail: true,
  customerCareUrl: true,
  ratingValue: true,
  ratingCount: true,
  ratingSource: true,
  ratingAsOf: true,
} as const;

type LenderProfile = Partial<
  Pick<
    Prisma.PartnerUncheckedCreateInput,
    | 'logoMediaId'
    | 'lenderKind'
    | 'rbiLicenceNo'
    | 'irdaiRegNo'
    | 'description'
    | 'websiteUrl'
    | 'cities'
    | 'grievanceOfficerName'
    | 'grievanceOfficerEmail'
    | 'grievanceOfficerPhone'
    | 'customerCarePhone'
    | 'customerCareEmail'
    | 'customerCareUrl'
    | 'ratingValue'
    | 'ratingCount'
    | 'ratingSource'
    | 'ratingAsOf'
  >
>;

@Injectable()
export class PartnersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly crypto: CryptoService,
    @Inject(APP_ENV) private readonly env: Env,
    private readonly catalogEvents: CatalogEvents,
  ) {}

  async create(
    data: {
      legalName: string;
      displayName: string;
      type: PartnerType;
      contactName?: string;
      contactEmail?: string;
      contactPhone?: string;
      coverage?: string[];
      internalNotes?: string;
    } & LenderProfile,
    actor: string,
    ctx: Ctx,
  ) {
    this.assertRating(data);
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.partner.create({
        data: { ...data, coverage: data.coverage ?? [], publicId: publicId('prt') },
        select: partnerView,
      });
      await this.audit.record(
        {
          actorId: actor,
          action: 'partner.created',
          entityType: 'partner',
          entityId: p.id,
          ...ctx,
        },
        tx,
      );
      return p;
    });
  }

  async get(id: string) {
    const p = await this.prisma.partner.findUnique({
      where: { id },
      select: {
        ...partnerView,
        contracts: true,
        integrations: { select: integrationView },
        offers: { include: { product: { select: { slug: true, name: true } } } },
      },
    });
    if (!p) throw new NotFoundException();
    return p;
  }

  async update(id: string, data: Prisma.PartnerUpdateInput, actor: string, ctx: Ctx) {
    const cur = await this.mustFind(id);
    if (cur.status === 'ARCHIVED') throw new ConflictException('Archived partners are read-only');
    const d = data as Record<string, unknown>;
    this.assertRating({
      ratingValue: d.ratingValue ?? cur.ratingValue,
      ratingSource: d.ratingSource ?? cur.ratingSource,
      ratingAsOf: d.ratingAsOf ?? cur.ratingAsOf,
    });
    return this.prisma.$transaction(async (tx) => {
      const p = await tx.partner.update({ where: { id }, data, select: partnerView });
      await this.audit.record(
        {
          actorId: actor,
          action: 'partner.updated',
          entityType: 'partner',
          entityId: id,
          metadata: { fields: Object.keys(data) },
          ...ctx,
        },
        tx,
      );
      return p;
    });
  }

  /** A rating is only publishable with its source and date (never an unattributed star score). */
  private assertRating(d: {
    ratingValue?: unknown;
    ratingSource?: unknown;
    ratingAsOf?: unknown;
  }): void {
    if (d.ratingValue !== undefined && d.ratingValue !== null && (!d.ratingSource || !d.ratingAsOf))
      throw new BadRequestException('A rating needs ratingSource and ratingAsOf');
  }

  private async mustFind(id: string) {
    const p = await this.prisma.partner.findUnique({ where: { id } });
    if (!p) throw new NotFoundException();
    return p;
  }

  async transition(id: string, to: PartnerStatus, actor: string, ctx: Ctx, reason?: string) {
    const p = await this.mustFind(id);
    if (!TRANSITIONS[p.status].includes(to))
      throw new ConflictException(`Cannot move partner from ${p.status} to ${to}`);
    const data: Prisma.PartnerUpdateInput = { status: to, statusReason: reason ?? null };
    if (to === 'PENDING_REVIEW') {
      const contracts = await this.prisma.partnerContract.count({ where: { partnerId: id } });
      if (!p.contactEmail || p.coverage.length === 0 || contracts === 0)
        throw new BadRequestException(
          'Needs contact email, coverage and at least one contract before review',
        );
      data.submittedBy = actor;
    }
    if (to === 'APPROVED') {
      if (p.status === 'PENDING_REVIEW' && p.submittedBy === actor)
        throw new ForbiddenException('The submitter cannot approve their own partner');
      data.approvedBy = actor;
      data.approvedAt = new Date();
    }
    if ((to === 'REJECTED' || to === 'SUSPENDED') && !reason)
      throw new BadRequestException('A reason is required');
    const out = await this.prisma.$transaction(async (tx) => {
      // optimistic lock on status so concurrent transitions cannot both win
      const r = await tx.partner.updateMany({
        where: { id, status: p.status },
        data: data as Prisma.PartnerUpdateManyMutationInput,
      });
      if (r.count !== 1) throw new ConflictException('Partner changed concurrently');
      if (to === 'SUSPENDED' || to === 'ARCHIVED')
        await tx.partnerIntegration.updateMany({
          where: { partnerId: id },
          data: { enabled: false },
        });
      await this.audit.record(
        {
          actorId: actor,
          action: `partner.${to.toLowerCase()}`,
          entityType: 'partner',
          entityId: id,
          metadata: { from: p.status, reason: reason ?? null },
          ...ctx,
        },
        tx,
      );
      return tx.partner.findUniqueOrThrow({ where: { id }, select: partnerView });
    });
    this.catalogEvents.changed(); // partner approval gates product visibility
    return out;
  }

  async addContract(
    partnerId: string,
    d: {
      reference: string;
      effectiveFrom: Date;
      effectiveTo?: Date;
      terms?: Prisma.InputJsonValue;
      documentRef?: string;
    },
    actor: string,
    ctx: Ctx,
  ) {
    await this.mustFind(partnerId);
    if (d.effectiveTo && d.effectiveTo <= d.effectiveFrom)
      throw new BadRequestException('effectiveTo must be after effectiveFrom');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const c = await tx.partnerContract.create({
          data: { partnerId, ...d, terms: d.terms ?? {}, createdBy: actor },
        });
        await this.audit.record(
          {
            actorId: actor,
            action: 'partner.contract_added',
            entityType: 'partner',
            entityId: partnerId,
            metadata: { reference: d.reference },
            ...ctx,
          },
          tx,
        );
        return c;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('Contract reference already exists');
      throw e;
    }
  }

  /** Credentials write path. Secrets are accepted but never returned. */
  async configureIntegration(
    partnerId: string,
    kind: string,
    d: {
      adapter: string;
      mode: IntegrationMode;
      config?: Prisma.InputJsonValue;
      secretRef?: string;
      webhookSecret?: string;
    },
    actor: string,
    ctx: Ctx,
  ) {
    await this.mustFind(partnerId);
    if (d.mode === 'SIMULATOR' && this.env.NODE_ENV === 'production')
      throw new BadRequestException('Simulator integrations are not allowed in production');
    if (d.webhookSecret && d.webhookSecret.length < 24)
      throw new BadRequestException('webhookSecret must be at least 24 characters');
    const data = {
      adapter: d.adapter,
      mode: d.mode,
      config: d.config ?? {},
      secretRef: d.secretRef ?? null,
      // any config change disables the integration until it is re-activated by an authorised user
      enabled: false,
      activatedBy: null,
      activatedAt: null,
      ...(d.webhookSecret ? { webhookSecretEncrypted: this.crypto.encrypt(d.webhookSecret) } : {}),
    };
    const row = await this.prisma.$transaction(async (tx) => {
      const r = await tx.partnerIntegration.upsert({
        where: { partnerId_kind: { partnerId, kind } },
        update: data,
        create: { partnerId, kind, ...data },
        select: integrationView,
      });
      await this.audit.record(
        {
          actorId: actor,
          action: 'integration.configured',
          entityType: 'partner',
          entityId: partnerId,
          metadata: {
            kind,
            adapter: d.adapter,
            mode: d.mode,
            secretChanged: !!d.webhookSecret || d.secretRef !== undefined,
          },
          ...ctx,
        },
        tx,
      );
      return r;
    });
    return row;
  }

  async activateIntegration(
    partnerId: string,
    kind: string,
    actor: string,
    canGoLive: boolean,
    ctx: Ctx,
  ) {
    const p = await this.mustFind(partnerId);
    if (p.status !== 'APPROVED')
      throw new ConflictException('Partner must be APPROVED to activate integrations');
    const i = await this.prisma.partnerIntegration.findUnique({
      where: { partnerId_kind: { partnerId, kind } },
    });
    if (!i) throw new NotFoundException();
    if (i.mode === 'LIVE' && !canGoLive)
      throw new ForbiddenException('Missing permission to activate LIVE integrations');
    if (i.mode === 'LIVE' && !i.secretRef)
      throw new BadRequestException(
        'LIVE integrations need a secretRef (secrets manager reference)',
      );
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.partnerIntegration.update({
        where: { id: i.id },
        data: { enabled: true, activatedBy: actor, activatedAt: new Date() },
        select: integrationView,
      });
      await this.audit.record(
        {
          actorId: actor,
          action: 'integration.activated',
          entityType: 'partner',
          entityId: partnerId,
          metadata: { kind, mode: i.mode },
          ...ctx,
        },
        tx,
      );
      return r;
    });
  }

  async deactivateIntegration(partnerId: string, kind: string, actor: string, ctx: Ctx) {
    const r = await this.prisma.partnerIntegration.updateMany({
      where: { partnerId, kind },
      data: { enabled: false },
    });
    if (r.count !== 1) throw new NotFoundException();
    await this.audit.record({
      actorId: actor,
      action: 'integration.deactivated',
      entityType: 'partner',
      entityId: partnerId,
      metadata: { kind },
      ...ctx,
    });
  }

  async setOffer(
    partnerId: string,
    productId: string,
    d: { approved: boolean; dailyCap?: number; terms?: Prisma.InputJsonValue },
    actor: string,
    ctx: Ctx,
  ) {
    const [p, product] = await Promise.all([
      this.mustFind(partnerId),
      this.prisma.product.findUnique({ where: { id: productId } }),
    ]);
    if (!product) throw new NotFoundException('Product not found');
    if (d.approved && p.status !== 'APPROVED')
      throw new ConflictException('Partner must be APPROVED');
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.partnerProduct.upsert({
        where: { partnerId_productId: { partnerId, productId } },
        update: { approved: d.approved, dailyCap: d.dailyCap ?? null, terms: d.terms ?? {} },
        create: {
          partnerId,
          productId,
          approved: d.approved,
          dailyCap: d.dailyCap,
          terms: d.terms ?? {},
        },
      });
      await this.audit.record(
        {
          actorId: actor,
          action: 'partner.offer_set',
          entityType: 'partner',
          entityId: partnerId,
          metadata: { productId, approved: d.approved },
          ...ctx,
        },
        tx,
      );
      return r;
    });
  }
}

/** Fields safe to return. Excludes secretRef value semantics? secretRef is only a pointer name, but hidden by default too. */
export const integrationView = {
  id: true,
  kind: true,
  adapter: true,
  mode: true,
  enabled: true,
  config: true,
  activatedAt: true,
  updatedAt: true,
} as const;
