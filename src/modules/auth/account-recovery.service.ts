import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ClientCtx } from '../../common/decorators/auth.decorators';
import { randomToken, sha256Hex } from '../../common/crypto/crypto.service';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthService } from './auth.service';

const TTL_MS = 30 * 60_000;
const MAX_PER_HOUR = 3;
const RESETTABLE = ['STAFF', 'AFFILIATE', 'INFLUENCER', 'PARTNER'] as const;

@Injectable()
export class AccountRecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /**
   * Always succeeds from the caller's point of view: no signal whether the address exists, is disabled,
   * or was rate limited. The token only ever travels by email and is stored as a hash.
   */
  async request(email: string, ci: ClientCtx): Promise<void> {
    const token = randomToken(32);
    const tokenHash = sha256Hex(token);
    const user = await this.prisma.user.findFirst({
      where: {
        email: email.toLowerCase(),
        type: { in: [...RESETTABLE] },
        status: { in: ['ACTIVE', 'LOCKED'] },
      },
    });
    if (!user?.email) return;
    const recent = await this.prisma.passwordResetToken.count({
      where: { userId: user.id, createdAt: { gt: new Date(Date.now() - 3_600_000) } },
    });
    if (recent >= MAX_PER_HOUR) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.create({
        data: { userId: user.id, tokenHash, expiresAt: new Date(Date.now() + TTL_MS), ip: ci.ip },
      });
      await this.audit.record(
        {
          actorId: user.id,
          action: 'auth.password_reset_requested',
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
    });
    const base = this.env.PASSWORD_RESET_URL ?? `${this.env.PUBLIC_BASE_URL}/reset-password`;
    await this.notifications.notify({
      templateKey: 'auth.password_reset',
      channel: 'EMAIL',
      to: { userId: user.id, email: user.email },
      vars: { name: user.fullName, link: `${base}?token=${token}` },
      idempotencyKey: `pwreset:${tokenHash}`,
    });
  }

  /** One-time use. Resets the password, ends every session, and leaves MFA exactly as it was (a reset is not an MFA bypass). */
  async confirm(token: string, newPassword: string, ci: ClientCtx): Promise<void> {
    const row = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: sha256Hex(token) },
    });
    if (!row || row.usedAt || row.expiresAt < new Date()) {
      await this.prisma.authenticationEvent.create({
        data: { event: 'PASSWORD_RESET_REJECTED', ip: ci.ip, userAgent: ci.userAgent },
      });
      throw new BadRequestException('This reset link is invalid or has expired');
    }
    const passwordHash = await this.auth.hashPassword(newPassword);
    const user = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count !== 1)
        throw new BadRequestException('This reset link is invalid or has expired'); // lost a race: only one use
      await tx.passwordResetToken.updateMany({
        where: { userId: row.userId, usedAt: null },
        data: { usedAt: new Date() },
      });
      const u = await tx.user.update({
        where: { id: row.userId },
        data: { passwordHash, failedAttempts: 0, lockedUntil: null },
      });
      await tx.userSession.updateMany({
        where: { userId: row.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.authenticationEvent.create({
        data: { event: 'PASSWORD_RESET', userId: u.id, ip: ci.ip, userAgent: ci.userAgent },
      });
      await this.audit.record(
        { actorId: u.id, action: 'auth.password_reset', ip: ci.ip, requestId: ci.requestId },
        tx,
      );
      return u;
    });
    if (user.email)
      await this.notifications.notify({
        templateKey: 'auth.password_changed',
        channel: 'EMAIL',
        to: { userId: user.id, email: user.email },
        vars: { name: user.fullName },
        idempotencyKey: `pwchanged:${row.id}`,
      });
  }
}
