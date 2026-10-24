import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { publicId } from '../../common/utils/ids';
import { CampaignStatus, ConversionType, Prisma } from '../../generated/prisma/client';
import { LinkEvents } from '../../common/hooks/hooks.module';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AuditService } from '../audit/audit.service';

interface Ctx {
  ip?: string;
  requestId?: string;
}

const TRANSITIONS: Record<CampaignStatus, CampaignStatus[]> = {
  DRAFT: ['PENDING_APPROVAL', 'CANCELLED'],
  PENDING_APPROVAL: ['SCHEDULED', 'ACTIVE', 'DRAFT', 'CANCELLED'],
  SCHEDULED: ['ACTIVE', 'PAUSED', 'CANCELLED'],
  ACTIVE: ['PAUSED', 'COMPLETED', 'CANCELLED'],
  PAUSED: ['ACTIVE', 'COMPLETED', 'CANCELLED'],
  COMPLETED: ['ARCHIVED'],
  CANCELLED: ['ARCHIVED'],
  ARCHIVED: [],
};

export interface CampaignInput {
  code: string;
  name: string;
  description?: string;
  categoryId?: string;
  startsAt: Date;
  endsAt: Date;
  geo?: string[];
  audience?: string;
  requiresContentApproval?: boolean;
  attributionWindowDays?: number;
  attributionModel?: 'FIRST_TOUCH' | 'LAST_TOUCH';
  qualifyingEvent?: ConversionType;
  budgetMinor?: number;
  maxConversions?: number;
  dailyConversionCap?: number;
  promoTerms?: string;
  complianceNotes?: string;
}

@Injectable()
export class CampaignsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly linkEvents: LinkEvents,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit(): void {
    // Lifecycle clock: SCHEDULED -> ACTIVE at start, ACTIVE/PAUSED -> COMPLETED after end.
    this.jobs.register(
      'campaign.tick',
      async () => {
        const now = new Date();
        await this.prisma.campaign.updateMany({
          where: { status: 'SCHEDULED', startsAt: { lte: now }, endsAt: { gt: now } },
          data: { status: 'ACTIVE' },
        });
        await this.prisma.campaign.updateMany({
          where: { status: { in: ['ACTIVE', 'PAUSED', 'SCHEDULED'] }, endsAt: { lte: now } },
          data: { status: 'COMPLETED' },
        });
      },
      { recurringMs: 60_000 },
    );
  }

  private data(i: Partial<CampaignInput>): Prisma.CampaignUncheckedUpdateInput {
    return {
      code: i.code,
      name: i.name,
      description: i.description,
      categoryId: i.categoryId,
      startsAt: i.startsAt,
      endsAt: i.endsAt,
      geo: i.geo,
      audience: i.audience,
      requiresContentApproval: i.requiresContentApproval,
      attributionWindowDays: i.attributionWindowDays,
      attributionModel: i.attributionModel,
      qualifyingEvent: i.qualifyingEvent,
      budgetMinor: i.budgetMinor !== undefined ? BigInt(i.budgetMinor) : undefined,
      maxConversions: i.maxConversions,
      dailyConversionCap: i.dailyConversionCap,
      promoTerms: i.promoTerms,
      complianceNotes: i.complianceNotes,
    };
  }

  async create(i: CampaignInput, actorId: string, ctx: Ctx) {
    if (i.endsAt <= i.startsAt) throw new BadRequestException('endsAt must be after startsAt');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const c = await tx.campaign.create({
          data: {
            ...(this.data(i) as Prisma.CampaignUncheckedCreateInput),
            publicId: publicId('cmp'),
            ownerId: actorId,
            code: i.code,
            name: i.name,
            startsAt: i.startsAt,
            endsAt: i.endsAt,
          },
        });
        await this.audit.record(
          {
            actorId,
            action: 'campaign.created',
            entityType: 'campaign',
            entityId: c.id,
            metadata: { code: c.code },
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
        return c;
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('Campaign code already exists');
      throw e;
    }
  }

  async get(id: string) {
    const c = await this.prisma.campaign.findUnique({
      where: { id },
      include: {
        products: true,
        landingPages: true,
        creatives: true,
        _count: { select: { participants: true, links: true } },
      },
    });
    if (!c) throw new NotFoundException();
    return c;
  }

  async update(id: string, i: Partial<CampaignInput>, actorId: string, ctx: Ctx) {
    const c = await this.get(id);
    if (c.status !== 'DRAFT')
      throw new ConflictException(
        'Only DRAFT campaigns can be edited; pause or recreate otherwise',
      );
    const startsAt = i.startsAt ?? c.startsAt;
    const endsAt = i.endsAt ?? c.endsAt;
    if (endsAt <= startsAt) throw new BadRequestException('endsAt must be after startsAt');
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.campaign.update({ where: { id }, data: this.data(i) });
      await this.audit.record(
        {
          actorId,
          action: 'campaign.updated',
          entityType: 'campaign',
          entityId: id,
          metadata: { fields: Object.keys(i) },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return u;
    });
  }

  async setProducts(id: string, productIds: string[], actorId: string) {
    const c = await this.get(id);
    if (c.status !== 'DRAFT') throw new ConflictException('Only DRAFT campaigns can be edited');
    const found = await this.prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true },
    });
    if (found.length !== new Set(productIds).size) throw new BadRequestException('Unknown product');
    await this.prisma.$transaction(async (tx) => {
      await tx.campaignProduct.deleteMany({ where: { campaignId: id } });
      await tx.campaignProduct.createMany({
        data: [...new Set(productIds)].map((productId) => ({ campaignId: id, productId })),
      });
      await this.audit.record(
        {
          actorId,
          action: 'campaign.products_set',
          entityType: 'campaign',
          entityId: id,
          metadata: { count: productIds.length },
        },
        tx,
      );
    });
  }

  async addLanding(id: string, d: { path: string; label: string }, actorId: string) {
    const c = await this.get(id);
    if (['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(c.status))
      throw new ConflictException('Campaign is closed');
    try {
      const lp = await this.prisma.campaignLandingPage.create({
        data: { campaignId: id, path: d.path, label: d.label },
      });
      await this.audit.record({
        actorId,
        action: 'campaign.landing_added',
        entityType: 'campaign',
        entityId: id,
        metadata: { path: d.path },
      });
      return lp;
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        (e.code === 'P2002' || e.code === 'P2004')
      )
        throw new BadRequestException('Duplicate or invalid landing path');
      throw e;
    }
  }

  async addCreative(
    id: string,
    d: { kind: string; title: string; ref: string; approved?: boolean },
  ) {
    await this.get(id);
    return this.prisma.campaignCreative.create({
      data: {
        campaignId: id,
        kind: d.kind,
        title: d.title,
        ref: d.ref,
        approved: d.approved ?? false,
      },
    });
  }

  async transition(id: string, to: CampaignStatus, actorId: string, ctx: Ctx, reason?: string) {
    const c = await this.get(id);
    if (!TRANSITIONS[c.status].includes(to))
      throw new ConflictException(`Cannot move campaign from ${c.status} to ${to}`);
    const data: Prisma.CampaignUncheckedUpdateManyInput = { status: to };
    if (to === 'PENDING_APPROVAL') {
      const problems: string[] = [];
      if (c.products.length === 0) problems.push('select at least one product');
      if (c.landingPages.length === 0) problems.push('add at least one approved landing page');
      if (!c.complianceNotes) problems.push('compliance notes are required');
      if (c.endsAt <= new Date()) problems.push('end date is in the past');
      if (problems.length)
        throw new BadRequestException({ message: 'Campaign is incomplete', problems });
      data.submittedBy = actorId;
    }
    if (to === 'SCHEDULED' || (to === 'ACTIVE' && c.status === 'PENDING_APPROVAL')) {
      throw new ConflictException('Use approve to leave PENDING_APPROVAL');
    }
    const out = await this.prisma.$transaction(async (tx) => {
      const r = await tx.campaign.updateMany({ where: { id, status: c.status }, data });
      if (r.count !== 1) throw new ConflictException('Campaign changed concurrently');
      await this.audit.record(
        {
          actorId,
          action: `campaign.${to.toLowerCase()}`,
          entityType: 'campaign',
          entityId: id,
          metadata: { from: c.status, reason: reason ?? null },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return tx.campaign.findUniqueOrThrow({ where: { id } });
    });
    this.linkEvents.changed();
    return out;
  }

  /** A campaign never goes live without a second person approving it. */
  async approve(id: string, actorId: string, ctx: Ctx) {
    const c = await this.get(id);
    if (c.status !== 'PENDING_APPROVAL')
      throw new ConflictException('Campaign is not awaiting approval');
    if (c.submittedBy === actorId)
      throw new ForbiddenException('The submitter cannot approve their own campaign');
    if (c.endsAt <= new Date()) throw new BadRequestException('End date is in the past');
    const to: CampaignStatus = c.startsAt > new Date() ? 'SCHEDULED' : 'ACTIVE';
    const out = await this.prisma.$transaction(async (tx) => {
      const r = await tx.campaign.updateMany({
        where: { id, status: 'PENDING_APPROVAL' },
        data: { status: to, approvedBy: actorId, approvedAt: new Date() },
      });
      if (r.count !== 1) throw new ConflictException('Campaign changed concurrently');
      await this.audit.record(
        {
          actorId,
          action: 'campaign.approved',
          entityType: 'campaign',
          entityId: id,
          metadata: { to },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return tx.campaign.findUniqueOrThrow({ where: { id } });
    });
    this.linkEvents.changed();
    return out;
  }

  // ───────────── participants ─────────────
  async invite(
    campaignId: string,
    publisherId: string,
    terms: Prisma.InputJsonValue | undefined,
    actorId: string,
  ) {
    const [c, p] = await Promise.all([
      this.get(campaignId),
      this.prisma.publisher.findUnique({ where: { id: publisherId } }),
    ]);
    if (!p || p.status !== 'ACTIVE') throw new BadRequestException('Publisher must be ACTIVE');
    if (['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(c.status))
      throw new ConflictException('Campaign is closed');
    const existing = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_publisherId: { campaignId, publisherId } },
    });
    if (existing && !['REJECTED', 'REMOVED'].includes(existing.status))
      throw new ConflictException(`Already ${existing.status}`);
    const row = existing
      ? await this.prisma.campaignParticipant.update({
          where: { id: existing.id },
          data: { status: 'INVITED', terms: terms ?? {}, decidedBy: null, decidedAt: null },
        })
      : await this.prisma.campaignParticipant.create({
          data: { campaignId, publisherId, status: 'INVITED', terms: terms ?? {} },
        });
    await this.audit.record({
      actorId,
      action: 'campaign.participant_invited',
      entityType: 'campaign',
      entityId: campaignId,
      metadata: { publisherId },
    });
    return row;
  }

  /** Publisher side: apply to an open campaign, or accept an invitation (which then still needs admin approval to create links). */
  async apply(campaignId: string, publisherUserId: string, pitch: string | undefined) {
    const p = await this.prisma.publisher.findUnique({ where: { userId: publisherUserId } });
    if (!p || p.status !== 'ACTIVE') throw new ForbiddenException('Your account is not active');
    const c = await this.prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!c || !['ACTIVE', 'SCHEDULED'].includes(c.status)) throw new NotFoundException();
    const existing = await this.prisma.campaignParticipant.findUnique({
      where: { campaignId_publisherId: { campaignId, publisherId: p.id } },
    });
    if (
      existing &&
      !['REJECTED', 'REMOVED'].includes(existing.status) &&
      existing.status !== 'INVITED'
    )
      throw new ConflictException(`Already ${existing.status}`);
    if (existing && ['REJECTED', 'REMOVED'].includes(existing.status))
      throw new ForbiddenException('You cannot re-apply to this campaign');
    return existing
      ? this.prisma.campaignParticipant.update({
          where: { id: existing.id },
          data: { status: 'APPLIED', pitch },
        })
      : this.prisma.campaignParticipant.create({
          data: { campaignId, publisherId: p.id, status: 'APPLIED', pitch },
        });
  }

  async decide(
    participantId: string,
    decision: 'APPROVED' | 'REJECTED' | 'REMOVED',
    actorId: string,
    terms?: Prisma.InputJsonValue,
  ) {
    const part = await this.prisma.campaignParticipant.findUnique({
      where: { id: participantId },
      include: { publisher: true, campaign: true },
    });
    if (!part) throw new NotFoundException();
    if (decision === 'APPROVED') {
      if (part.status !== 'APPLIED' && part.status !== 'INVITED')
        throw new ConflictException(`Cannot approve a ${part.status} participant`);
      if (part.publisher.status !== 'ACTIVE')
        throw new BadRequestException('Publisher is not ACTIVE');
      if (['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(part.campaign.status))
        throw new ConflictException('Campaign is closed');
    }
    const out = await this.prisma.$transaction(async (tx) => {
      const r = await tx.campaignParticipant.updateMany({
        where: { id: participantId, status: part.status },
        data: {
          status: decision,
          decidedBy: actorId,
          decidedAt: new Date(),
          ...(terms ? { terms } : {}),
        },
      });
      if (r.count !== 1) throw new ConflictException('Changed concurrently');
      // Removal immediately kills the participant's links for this campaign.
      if (decision !== 'APPROVED')
        await tx.trackingLink.updateMany({
          where: { participantId, status: 'ACTIVE' },
          data: { status: 'REVOKED' },
        });
      await this.audit.record(
        {
          actorId,
          action: `campaign.participant_${decision.toLowerCase()}`,
          entityType: 'campaign',
          entityId: part.campaignId,
          metadata: { publisherId: part.publisherId },
        },
        tx,
      );
      return tx.campaignParticipant.findUniqueOrThrow({ where: { id: participantId } });
    });
    this.linkEvents.changed();
    return out;
  }

  // ───────────── content approval (separate from link authorisation) ─────────────
  async submitContent(
    publisherUserId: string,
    participantId: string,
    d: { kind: string; contentRef: string; disclosureIncluded: boolean },
  ) {
    const part = await this.prisma.campaignParticipant.findFirst({
      where: { id: participantId, publisher: { userId: publisherUserId }, status: 'APPROVED' },
    });
    if (!part) throw new NotFoundException();
    if (!d.disclosureIncluded)
      throw new BadRequestException('Required advertising disclosure must be included');
    return this.prisma.contentSubmission.create({
      data: { participantId, kind: d.kind, contentRef: d.contentRef, disclosureIncluded: true },
    });
  }

  async reviewContent(
    submissionId: string,
    verdict: 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED',
    notes: string | undefined,
    actorId: string,
  ) {
    if (verdict !== 'APPROVED' && !notes)
      throw new BadRequestException('Notes are required when not approving');
    const r = await this.prisma.contentSubmission.updateMany({
      where: { id: submissionId, status: 'SUBMITTED' },
      data: { status: verdict, reviewNotes: notes, reviewedBy: actorId },
    });
    if (r.count !== 1) throw new ConflictException('Submission is not awaiting review');
    await this.audit.record({
      actorId,
      action: `content.${verdict.toLowerCase()}`,
      entityType: 'content_submission',
      entityId: submissionId,
    });
  }

  async setPublishedUrl(publisherUserId: string, submissionId: string, url: string) {
    const s = await this.prisma.contentSubmission.findFirst({
      where: {
        id: submissionId,
        status: 'APPROVED',
        participant: { publisher: { userId: publisherUserId } },
      },
    });
    if (!s) throw new NotFoundException();
    return this.prisma.contentSubmission.update({
      where: { id: submissionId },
      data: { publishedUrl: url },
    });
  }
}
