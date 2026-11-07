import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { Secret, TOTP } from 'otpauth';
import { randomUUID } from 'node:crypto';
import { ClientCtx } from '../../common/decorators/auth.decorators';
import { CryptoService, randomToken, sha256Hex } from '../../common/crypto/crypto.service';
import { AccessTokenClaims, MfaTokenClaims } from '../../common/types/auth-user';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 }; // OWASP minimum for argon2id
const TOTP_PERIOD = 30;
const MFA_TOKEN_TTL = 300;

const totpFor = (secret: string, label = 'user'): TOTP =>
  new TOTP({
    issuer: 'FinMarketplace',
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: TOTP_PERIOD,
    secret: Secret.fromBase32(secret),
  });

export interface Issued {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  expiresIn: number;
}

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  hashPassword(pw: string): Promise<string> {
    return hash(pw, ARGON);
  }

  private event(event: string, ci: ClientCtx, userId?: string, email?: string): Promise<unknown> {
    return this.prisma.authenticationEvent.create({
      data: { event, userId, email: email?.slice(0, 254), ip: ci.ip, userAgent: ci.userAgent },
    });
  }

  /** Step 1 (staff). Always costs one argon2 verify so timing does not reveal account existence. */
  async login(
    email: string,
    password: string,
    ci: ClientCtx,
  ): Promise<{ mfaToken: string; mfa: 'ENROLL' | 'VERIFY' } | { issued: Issued }> {
    const user = await this.prisma.user.findFirst({
      where: { email: email.toLowerCase(), type: 'STAFF' },
      include: { mfa: { where: { type: 'TOTP', confirmedAt: { not: null } } } },
    });
    this.dummyHash ??= this.hashPassword('dummy-password-for-timing');
    const ok = await verify(user?.passwordHash ?? (await this.dummyHash), password).catch(
      () => false,
    );
    const now = new Date();
    const locked = !!user && user.lockedUntil !== null && user.lockedUntil > now;

    if (!user || !ok || locked || user.status === 'DISABLED') {
      if (user && !locked && user.status !== 'DISABLED') await this.registerFailure(user.id);
      await this.event(locked ? 'LOGIN_LOCKED' : 'LOGIN_FAILED', ci, user?.id, email);
      throw new UnauthorizedException('Invalid credentials');
    }
    await this.event('LOGIN_PASSWORD_OK', ci, user.id, email);
    if (this.env.DEV_STAFF_PASSWORD_ONLY) {
      // Local development convenience only (env validation refuses this flag in production). Audited as such.
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
      });
      const issued = await this.createSession(user.id, user.type, ci, randomUUID(), new Date());
      await this.event('LOGIN_SUCCESS', ci, user.id, email);
      await this.audit.record({ actorId: user.id, action: 'auth.login_dev_password_only', ...ci });
      return { issued };
    }
    const mfaToken = await this.jwt.signAsync(
      { sub: user.id, use: 'mfa' } satisfies MfaTokenClaims,
      { expiresIn: MFA_TOKEN_TTL },
    );
    return { mfaToken, mfa: user.mfa.length > 0 ? 'VERIFY' : 'ENROLL' };
  }

  /**
   * Step 1 for lender / insurer portal users. Same mechanism as staff: password then TOTP (/auth/mfa/*), because partner
   * users see customer lead data. The dev "password only" shortcut is deliberately NOT honoured here.
   */
  async partnerLogin(
    email: string,
    password: string,
    ci: ClientCtx,
  ): Promise<{ mfaToken: string; mfa: 'ENROLL' | 'VERIFY' }> {
    const user = await this.prisma.user.findFirst({
      where: { email: email.toLowerCase(), type: 'PARTNER' },
      include: {
        mfa: { where: { type: 'TOTP', confirmedAt: { not: null } } },
        partnerUsers: { where: { disabledAt: null }, include: { partner: true } },
      },
    });
    this.dummyHash ??= this.hashPassword('dummy-password-for-timing');
    const ok = await verify(user?.passwordHash ?? (await this.dummyHash), password).catch(
      () => false,
    );
    const locked = !!user && user.lockedUntil !== null && user.lockedUntil > new Date();
    const member = user?.partnerUsers.find((m) => m.partner.status === 'APPROVED');
    if (!user || !ok || locked || user.status !== 'ACTIVE' || !member) {
      if (user && !locked && user.status === 'ACTIVE') await this.registerFailure(user.id);
      await this.event(locked ? 'LOGIN_LOCKED' : 'LOGIN_FAILED', ci, user?.id, email);
      throw new UnauthorizedException('Invalid credentials');
    }
    await this.event('LOGIN_PASSWORD_OK', ci, user.id, email);
    const mfaToken = await this.jwt.signAsync(
      { sub: user.id, use: 'mfa' } satisfies MfaTokenClaims,
      { expiresIn: MFA_TOKEN_TTL },
    );
    return { mfaToken, mfa: user.mfa.length > 0 ? 'VERIFY' : 'ENROLL' };
  }

  /** Re-authentication for sensitive self-service changes (e.g. payout details). Counts failures toward lockout. */
  async confirmPassword(userId: string, password: string, ci: ClientCtx): Promise<void> {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const ok = !!u.passwordHash && (await verify(u.passwordHash, password).catch(() => false));
    if (!ok) {
      await this.registerFailure(userId);
      await this.event('REAUTH_FAILED', ci, userId);
      throw new UnauthorizedException('Password is incorrect');
    }
  }

  /** Affiliate / influencer password login (no MFA enrolment required; payout changes use re-authentication). */
  async portalLogin(email: string, password: string, ci: ClientCtx): Promise<Issued> {
    const user = await this.prisma.user.findFirst({
      where: { email: email.toLowerCase(), type: { in: ['AFFILIATE', 'INFLUENCER'] } },
      include: { publisher: true },
    });
    this.dummyHash ??= this.hashPassword('dummy-password-for-timing');
    const ok = await verify(user?.passwordHash ?? (await this.dummyHash), password).catch(
      () => false,
    );
    const locked = !!user && user.lockedUntil !== null && user.lockedUntil > new Date();
    const blocked =
      !user ||
      user.status !== 'ACTIVE' ||
      !user.publisher ||
      ['REJECTED', 'TERMINATED'].includes(user.publisher.status);
    if (blocked || !ok || locked) {
      if (user && !locked && !blocked) await this.registerFailure(user.id);
      await this.event(locked ? 'LOGIN_LOCKED' : 'LOGIN_FAILED', ci, user?.id, email);
      throw new UnauthorizedException('Invalid credentials');
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    await this.event('LOGIN_SUCCESS', ci, user.id, email);
    return this.createSession(user.id, user.type, ci, randomUUID(), null);
  }

  private async registerFailure(userId: string): Promise<void> {
    const u = await this.prisma.user.update({
      where: { id: userId },
      data: { failedAttempts: { increment: 1 } },
    });
    if (u.failedAttempts >= this.env.LOGIN_MAX_FAILURES) {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          failedAttempts: 0,
          lockedUntil: new Date(Date.now() + this.env.LOGIN_LOCK_SECONDS * 1000),
        },
      });
    }
  }

  private async userFromMfaToken(token: string): Promise<string> {
    try {
      const c = await this.jwt.verifyAsync<MfaTokenClaims>(token, { algorithms: ['HS256'] });
      if (c.use !== 'mfa') throw new Error();
      return c.sub;
    } catch {
      throw new UnauthorizedException();
    }
  }

  async enrollMfa(mfaToken: string): Promise<{ secret: string; otpauthUrl: string }> {
    const userId = await this.userFromMfaToken(mfaToken);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const existing = await this.prisma.mfaFactor.findUnique({
      where: { userId_type: { userId, type: 'TOTP' } },
    });
    if (existing?.confirmedAt) throw new ForbiddenException('MFA already enrolled');
    const secret = new Secret({ size: 20 }).base32;
    const data = { secretEncrypted: this.crypto.encrypt(secret), lastUsedStep: null };
    await this.prisma.mfaFactor.upsert({
      where: { userId_type: { userId, type: 'TOTP' } },
      update: data,
      create: { userId, type: 'TOTP', ...data },
    });
    return {
      secret,
      otpauthUrl: totpFor(secret, user.email ?? user.id).toString(),
    };
  }

  /** Verifies a TOTP with replay protection. Returns whether the code was valid. */
  private async checkTotp(
    userId: string,
    code: string,
    allowUnconfirmed: boolean,
  ): Promise<boolean> {
    const factor = await this.prisma.mfaFactor.findUnique({
      where: { userId_type: { userId, type: 'TOTP' } },
    });
    if (!factor || (!factor.confirmedAt && !allowUnconfirmed)) return false;
    const delta = totpFor(this.crypto.decrypt(factor.secretEncrypted)).validate({
      token: code,
      window: 1,
    });
    if (delta === null) return false;
    const step = BigInt(Math.floor(Date.now() / 1000 / TOTP_PERIOD) + delta);
    // atomic replay guard: only advance if strictly newer
    const upd = await this.prisma.mfaFactor.updateMany({
      where: { id: factor.id, OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }] },
      data: { lastUsedStep: step, confirmedAt: factor.confirmedAt ?? new Date() },
    });
    return upd.count === 1;
  }

  async verifyMfa(mfaToken: string, code: string, ci: ClientCtx): Promise<Issued> {
    const userId = await this.userFromMfaToken(mfaToken);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.status !== 'ACTIVE' || (user.lockedUntil && user.lockedUntil > new Date()))
      throw new UnauthorizedException();
    if (!(await this.checkTotp(userId, code, true))) {
      await this.registerFailure(userId);
      await this.event('MFA_FAILED', ci, userId);
      throw new UnauthorizedException('Invalid code');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    const issued = await this.createSession(userId, user.type, ci, randomUUID(), new Date());
    await this.event('LOGIN_SUCCESS', ci, userId);
    await this.audit.record({ actorId: userId, action: 'auth.login', ...ci });
    return issued;
  }

  /** Issues tokens for an already-authenticated principal (customer OTP, portal login). */
  issueSession(
    userId: string,
    type: string,
    ci: ClientCtx,
    mfaAt: Date | null = null,
  ): Promise<Issued> {
    return this.createSession(userId, type, ci, randomUUID(), mfaAt);
  }

  private async createSession(
    userId: string,
    type: string,
    ci: ClientCtx,
    familyId: string,
    mfaAt: Date | null,
  ): Promise<Issued> {
    const refreshToken = randomToken(48);
    const refreshExpiresAt = new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_SECONDS * 1000);
    const session = await this.prisma.userSession.create({
      data: {
        userId,
        familyId,
        refreshTokenHash: sha256Hex(refreshToken),
        mfaVerifiedAt: mfaAt,
        ip: ci.ip,
        userAgent: ci.userAgent,
        expiresAt: refreshExpiresAt,
      },
    });
    return {
      ...(await this.accessFor(session.id, userId, type, mfaAt)),
      refreshToken,
      refreshExpiresAt,
    };
  }

  private async accessFor(sessionId: string, userId: string, type: string, mfaAt: Date | null) {
    const claims: AccessTokenClaims = {
      sub: userId,
      typ: type as AccessTokenClaims['typ'],
      sid: sessionId,
      mfa: mfaAt ? Math.floor(mfaAt.getTime() / 1000) : null,
      use: 'access',
    };
    return {
      accessToken: await this.jwt.signAsync(claims, {
        expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
      }),
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
    };
  }

  /** Rotating refresh with reuse detection: replaying a rotated token revokes the whole family. */
  async refresh(refreshToken: string, ci: ClientCtx): Promise<Issued> {
    const session = await this.prisma.userSession.findUnique({
      where: { refreshTokenHash: sha256Hex(refreshToken) },
      include: { user: true },
    });
    if (!session) throw new UnauthorizedException();
    if (session.rotatedAt || session.revokedAt) {
      await this.prisma.userSession.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.event('REFRESH_REUSE', ci, session.userId);
      await this.audit.record({
        actorId: session.userId,
        action: 'auth.refresh_reuse_detected',
        metadata: { familyId: session.familyId },
        ...ci,
      });
      throw new UnauthorizedException();
    }
    if (session.expiresAt < new Date() || session.user.status !== 'ACTIVE')
      throw new UnauthorizedException();
    // atomic claim: only one concurrent refresh can rotate this token
    const claimed = await this.prisma.userSession.updateMany({
      where: { id: session.id, rotatedAt: null, revokedAt: null },
      data: { rotatedAt: new Date(), revokedAt: new Date() },
    });
    if (claimed.count !== 1) throw new UnauthorizedException();
    return this.createSession(
      session.userId,
      session.user.type,
      ci,
      session.familyId,
      session.mfaVerifiedAt,
    );
  }

  /** Fresh MFA for the current session (needed by RequireStepUp endpoints). */
  async stepUp(
    userId: string,
    sessionId: string,
    code: string,
    ci: ClientCtx,
  ): Promise<{ accessToken: string; expiresIn: number }> {
    if (!(await this.checkTotp(userId, code, false))) {
      await this.registerFailure(userId);
      await this.event('MFA_FAILED', ci, userId);
      throw new UnauthorizedException('Invalid code');
    }
    const now = new Date();
    const s = await this.prisma.userSession.update({
      where: { id: sessionId },
      data: { mfaVerifiedAt: now },
      include: { user: true },
    });
    await this.audit.record({ actorId: userId, action: 'auth.step_up', ...ci });
    return this.accessFor(s.id, userId, s.user.type, now);
  }

  /** Verifies the current password, sets a new one, and revokes every other session. */
  async changePassword(
    userId: string,
    sessionId: string,
    current: string,
    next: string,
    ci: ClientCtx,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.passwordHash || !(await verify(user.passwordHash, current).catch(() => false))) {
      await this.event('PASSWORD_CHANGE_FAILED', ci, userId);
      throw new UnauthorizedException('Invalid credentials');
    }
    if (current === next)
      throw new BadRequestException('New password must differ from the current one');
    const passwordHash = await this.hashPassword(next);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.userSession.updateMany({
        where: { userId, id: { not: sessionId }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        { actorId: userId, action: 'auth.password_changed', ip: ci.ip, requestId: ci.requestId },
        tx,
      );
    });
  }

  async logout(sessionId: string, userId: string, ci: ClientCtx): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.event('LOGOUT', ci, userId);
  }

  async logoutAll(userId: string, ci: ClientCtx): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.event('LOGOUT_ALL', ci, userId);
  }
}
