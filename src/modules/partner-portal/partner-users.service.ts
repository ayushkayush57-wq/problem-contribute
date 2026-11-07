import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PartnerUserRole } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AccountRecoveryService } from '../auth/account-recovery.service';
import { AuthService } from '../auth/auth.service';
import { AuditService } from '../audit/audit.service';

interface Ctx {
  ip?: string;
  requestId?: string;
}

/**
 * Partner users are created without a usable password: the invitee sets one through the normal password-reset email
 * (single-use token, stored hashed) and then enrols TOTP at first login. No password ever travels through staff hands.
 */
@Injectable()
export class PartnerUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly recovery: AccountRecoveryService,
    private readonly audit: AuditService,
  ) {}

  async list(partnerId: string) {
    const rows = await this.prisma.partnerUser.findMany({
      where: { partnerId },
      include: {
        user: { select: { email: true, fullName: true, lastLoginAt: true, status: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((r) => ({
      id: r.id,
      email: r.user.email,
      fullName: r.user.fullName,
      role: r.role,
      disabled: !!r.disabledAt || r.user.status !== 'ACTIVE',
      lastLoginAt: r.user.lastLoginAt,
      createdAt: r.createdAt,
    }));
  }

  async create(
    partnerId: string,
    d: { email: string; fullName: string; role: PartnerUserRole },
    actorId: string,
    ctx: Ctx,
  ) {
    const email = d.email.toLowerCase();
    const partner = await this.prisma.partner.findUnique({ where: { id: partnerId } });
    if (!partner) throw new NotFoundException();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) throw new ConflictException('That email address is already in use');
    const passwordHash = await this.auth.hashPassword(randomBytes(32).toString('base64url'));
    const member = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { type: 'PARTNER', email, fullName: d.fullName, passwordHash },
      });
      const m = await tx.partnerUser.create({
        data: { userId: user.id, partnerId, role: d.role, createdBy: actorId },
      });
      await this.audit.record(
        {
          actorId,
          action: 'partner_portal.user_created',
          entityType: 'partner_user',
          entityId: m.id,
          metadata: { partnerId, role: d.role },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return m;
    });
    await this.recovery.request(email, { ip: ctx.ip, requestId: ctx.requestId });
    return { id: member.id, email, role: d.role };
  }

  async resendInvite(partnerId: string, memberId: string, ctx: Ctx) {
    const m = await this.prisma.partnerUser.findFirst({
      where: { id: memberId, partnerId, disabledAt: null },
      include: { user: true },
    });
    if (!m?.user.email) throw new NotFoundException();
    await this.recovery.request(m.user.email, { ip: ctx.ip, requestId: ctx.requestId });
  }

  /** Staff: disable or re-enable a membership. Sessions end immediately. */
  async setDisabled(
    partnerId: string,
    memberId: string,
    disabled: boolean,
    actorId: string,
    ctx: Ctx,
  ) {
    const m = await this.prisma.partnerUser.findFirst({ where: { id: memberId, partnerId } });
    if (!m) throw new NotFoundException();
    await this.prisma.$transaction(async (tx) => {
      await tx.partnerUser.update({
        where: { id: m.id },
        data: { disabledAt: disabled ? new Date() : null },
      });
      if (disabled)
        await tx.userSession.updateMany({
          where: { userId: m.userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      await this.audit.record(
        {
          actorId,
          action: disabled ? 'partner_portal.user_disabled' : 'partner_portal.user_enabled',
          entityType: 'partner_user',
          entityId: m.id,
          metadata: { partnerId },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
}
