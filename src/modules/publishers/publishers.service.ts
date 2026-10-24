import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { Prisma, PublisherStatus, PublisherType } from '../../generated/prisma/client';
import { LinkEvents } from '../../common/hooks/hooks.module';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';

interface Ctx {
  ip?: string;
  requestId?: string;
}

export const CURRENT_TERMS_VERSION = '2026-01';

const TRANSITIONS: Record<PublisherStatus, PublisherStatus[]> = {
  REGISTERED: ['VERIFICATION_PENDING'],
  VERIFICATION_PENDING: ['UNDER_REVIEW', 'REJECTED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'VERIFICATION_PENDING'],
  APPROVED: ['ACTIVE', 'SUSPENDED', 'TERMINATED'],
  REJECTED: [],
  ACTIVE: ['SUSPENDED', 'TERMINATED'],
  SUSPENDED: ['ACTIVE', 'TERMINATED'],
  TERMINATED: [],
};

export interface RegisterInput {
  type: PublisherType;
  email: string;
  password: string;
  displayName: string;
  legalName?: string;
  phone: string;
  orgType?: string;
  website?: string;
  socialProfiles?: { platform: string; url: string; followers?: number }[];
  trafficSources?: string[];
  promoMethods?: string[];
  contentCategory?: string;
  acceptTerms: boolean;
  termsVersion: string;
}

@Injectable()
export class PublishersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly audit: AuditService,
    private readonly linkEvents: LinkEvents,
    private readonly notifications: NotificationsService,
    private readonly auth: AuthService,
  ) {}

  async register(i: RegisterInput, ctx: Ctx) {
    if (!i.acceptTerms || i.termsVersion !== CURRENT_TERMS_VERSION)
      throw new BadRequestException('You must accept the current publisher terms');
    if (i.type === 'INFLUENCER' && (!i.socialProfiles || i.socialProfiles.length === 0))
      throw new BadRequestException('Influencers must submit at least one social profile');
    const email = i.email.toLowerCase();
    const phone = this.pii.phone(i.phone);
    if (await this.prisma.user.findUnique({ where: { email } })) {
      // Same status as success would be an oracle; a 409 here is acceptable for sign-up UX but we avoid detail.
      throw new ConflictException('Unable to register with these details');
    }
    const passwordHash = await this.auth.hashPassword(i.password);
    try {
      const p = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { type: i.type, email, fullName: i.displayName, passwordHash },
        });
        const pub = await tx.publisher.create({
          data: {
            publicId: publicId(i.type === 'AFFILIATE' ? 'aff' : 'inf'),
            userId: user.id,
            type: i.type,
            displayName: i.displayName,
            legalName: i.legalName,
            orgType: i.orgType,
            website: i.website,
            socialProfiles: (i.socialProfiles ?? []) as Prisma.InputJsonValue,
            trafficSources: i.trafficSources ?? [],
            promoMethods: i.promoMethods ?? [],
            contentCategory: i.contentCategory,
            phoneHash: phone.hash,
            emailHash: this.pii.blindIndex(email),
            termsVersion: i.termsVersion,
            termsAcceptedAt: new Date(),
          },
        });
        await this.audit.record(
          {
            actorId: user.id,
            action: 'publisher.registered',
            entityType: 'publisher',
            entityId: pub.id,
            metadata: { type: i.type },
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
        return pub;
      });
      return { publicId: p.publicId, status: p.status };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('Unable to register with these details');
      throw e;
    }
  }

  async addVerification(
    publisherId: string,
    d: {
      kind: string;
      status: 'PENDING' | 'VERIFIED' | 'REJECTED';
      reference?: string;
      notes?: string;
    },
    actorId: string,
    ctx: Ctx,
  ) {
    const p = await this.mustFind(publisherId);
    if (['TERMINATED', 'REJECTED'].includes(p.status))
      throw new ConflictException('Publisher is closed');
    return this.prisma.$transaction(async (tx) => {
      const v = await tx.publisherVerification.upsert({
        where: { publisherId_kind: { publisherId, kind: d.kind } },
        update: {
          status: d.status,
          reference: d.reference,
          notes: d.notes,
          reviewedBy: actorId,
          reviewedAt: new Date(),
        },
        create: {
          publisherId,
          kind: d.kind,
          status: d.status,
          reference: d.reference,
          notes: d.notes,
          reviewedBy: actorId,
          reviewedAt: new Date(),
        },
      });
      await this.audit.record(
        {
          actorId,
          action: 'publisher.verification_set',
          entityType: 'publisher',
          entityId: publisherId,
          metadata: { kind: d.kind, status: d.status },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return v;
    });
  }

  private async mustFind(id: string) {
    const p = await this.prisma.publisher.findUnique({ where: { id } });
    if (!p) throw new NotFoundException();
    return p;
  }

  async transition(
    id: string,
    to: PublisherStatus,
    actorId: string,
    reason: string | undefined,
    ctx: Ctx,
  ) {
    const p = await this.mustFind(id);
    if (!TRANSITIONS[p.status].includes(to))
      throw new ConflictException(`Cannot move publisher from ${p.status} to ${to}`);
    if (['REJECTED', 'SUSPENDED', 'TERMINATED'].includes(to) && !reason)
      throw new BadRequestException('A reason is required');
    const data: Prisma.PublisherUpdateManyMutationInput = {
      status: to,
      statusReason: reason ?? null,
    };
    if (to === 'UNDER_REVIEW') {
      const idv = await this.prisma.publisherVerification.findUnique({
        where: { publisherId_kind: { publisherId: id, kind: 'IDENTITY' } },
      });
      if (!idv) throw new BadRequestException('Record an IDENTITY verification before review');
    }
    if (to === 'APPROVED') {
      const verifs = await this.prisma.publisherVerification.findMany({
        where: { publisherId: id },
      });
      const need = p.type === 'INFLUENCER' ? ['IDENTITY', 'SOCIAL'] : ['IDENTITY'];
      const missing = need.filter((k) => verifs.find((v) => v.kind === k)?.status !== 'VERIFIED');
      if (missing.length)
        throw new BadRequestException(`Verification incomplete: ${missing.join(', ')}`);
      if (p.reviewedBy === actorId)
        throw new ForbiddenException('The reviewer cannot also approve this publisher');
      data.approvedAt = new Date();
    }
    if (to === 'UNDER_REVIEW')
      (data as Prisma.PublisherUncheckedUpdateManyInput).reviewedBy = actorId;
    if (to === 'APPROVED') (data as Prisma.PublisherUncheckedUpdateManyInput).approvedBy = actorId;
    const out = await this.prisma.$transaction(async (tx) => {
      const r = await tx.publisher.updateMany({ where: { id, status: p.status }, data });
      if (r.count !== 1) throw new ConflictException('Publisher changed concurrently');
      if (to === 'SUSPENDED' || to === 'TERMINATED') {
        // links stop resolving immediately and sessions are cut
        await tx.trackingLink.updateMany({
          where: { publisherId: id, status: 'ACTIVE' },
          data: { status: 'REVOKED' },
        });
        if (to === 'TERMINATED')
          await tx.userSession.updateMany({
            where: { userId: p.userId, revokedAt: null },
            data: { revokedAt: new Date() },
          });
      }
      await this.audit.record(
        {
          actorId,
          action: `publisher.${to.toLowerCase()}`,
          entityType: 'publisher',
          entityId: id,
          metadata: { from: p.status, reason: reason ?? null },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return tx.publisher.findUniqueOrThrow({ where: { id } });
    });
    this.linkEvents.changed();
    if (to === 'ACTIVE') {
      const u = await this.prisma.user.findUnique({ where: { id: p.userId } });
      if (u?.email)
        await this.notifications.notify({
          templateKey: 'publisher.activated',
          channel: 'EMAIL',
          to: { userId: u.id, email: u.email },
          vars: { name: p.displayName },
          idempotencyKey: `publisher.activated:${id}:${Date.now()}`,
        });
    }
    return out;
  }

  view(p: Prisma.PublisherGetPayload<object>) {
    return {
      id: p.id,
      publicId: p.publicId,
      type: p.type,
      status: p.status,
      displayName: p.displayName,
      orgType: p.orgType,
      website: p.website,
      trafficSources: p.trafficSources,
      promoMethods: p.promoMethods,
      contentCategory: p.contentCategory,
      createdAt: p.createdAt,
      approvedAt: p.approvedAt,
    };
  }
}
