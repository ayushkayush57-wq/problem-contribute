import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { ClientCtx } from '../../common/decorators/auth.decorators';
import { safeEqual } from '../../common/crypto/crypto.service';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { SMS_PORT, SmsPort } from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';

const OTP_TTL_MS = 5 * 60_000;
const COOLDOWN_MS = 30_000;
const MAX_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
/**
 * Outside production, the OTP is this fixed value so testers can sign in without a real SMS. It is NEVER used
 * when NODE_ENV=production, so a real deployment always issues a random one-time code. The rest of the flow
 * (expiry, attempt cap, single-use, hashing) is identical either way.
 */
const DEV_OTP = '123456';
const isProd = () => process.env.NODE_ENV === 'production';

@Injectable()
export class CustomerAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    @Inject(SMS_PORT) private readonly sms: SmsPort,
  ) {}

  private codeHash(phoneHash: string, code: string): string {
    return this.pii.blindIndex(`otp:${phoneHash}:${code}`);
  }

  /** Always answers the same way whether or not the number is registered (no enumeration). */
  async requestOtp(rawPhone: string, ci: ClientCtx): Promise<{ expiresInSeconds: number }> {
    const phone = this.pii.phone(rawPhone);
    const now = Date.now();
    const recent = await this.prisma.otpChallenge.findMany({
      where: { phoneHash: phone.hash, createdAt: { gt: new Date(now - 3_600_000) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (recent[0] && now - recent[0].createdAt.getTime() < COOLDOWN_MS)
      throw new HttpException(
        'Please wait before requesting another code',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if (recent.length >= MAX_PER_HOUR)
      throw new HttpException(
        'Too many codes requested. Try again later',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const code = isProd() ? String(randomInt(100_000, 1_000_000)) : DEV_OTP;
    const ch = await this.prisma.otpChallenge.create({
      data: {
        phoneHash: phone.hash,
        codeHash: this.codeHash(phone.hash, code),
        expiresAt: new Date(now + OTP_TTL_MS),
        ip: ci.ip,
      },
    });
    try {
      await this.sms.sendOtp(phone.normalized, code, { idempotencyKey: ch.id });
    } catch (e) {
      // An undelivered code must not stay valid, and a provider outage must not burn the user's hourly quota.
      await this.prisma.otpChallenge.delete({ where: { id: ch.id } }).catch(() => undefined);
      throw e; // adapters throw generic 502/503 errors that carry no provider detail
    }
    return { expiresInSeconds: OTP_TTL_MS / 1000 };
  }

  async verifyOtp(rawPhone: string, code: string, name: string | undefined, ci: ClientCtx) {
    const phone = this.pii.phone(rawPhone);
    const ch = await this.prisma.otpChallenge.findFirst({
      where: { phoneHash: phone.hash, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!ch || ch.attempts >= MAX_ATTEMPTS)
      throw new UnauthorizedException('Invalid or expired code');
    // atomic attempt counter: parallel guesses cannot exceed the cap
    const bumped = await this.prisma.otpChallenge.updateMany({
      where: { id: ch.id, consumedAt: null, attempts: { lt: MAX_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (bumped.count !== 1) throw new UnauthorizedException('Invalid or expired code');
    if (!safeEqual(ch.codeHash, this.codeHash(phone.hash, code))) {
      await this.prisma.authenticationEvent.create({
        data: { event: 'OTP_FAILED', ip: ci.ip, userAgent: ci.userAgent },
      });
      throw new UnauthorizedException('Invalid or expired code');
    }
    const used = await this.prisma.otpChallenge.updateMany({
      where: { id: ch.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (used.count !== 1) throw new UnauthorizedException('Invalid or expired code');

    let customer = await this.prisma.customer.findUnique({
      where: { phoneHash: phone.hash },
      include: { user: true },
    });
    let isNew = false;
    if (customer?.anonymizedAt) throw new UnauthorizedException('Invalid or expired code');
    if (customer && customer.user.status !== 'ACTIVE')
      throw new UnauthorizedException('Account unavailable');
    if (!customer) {
      isNew = true;
      customer = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { type: 'CUSTOMER', fullName: name ?? 'Customer' },
        });
        const c = await tx.customer.create({
          data: {
            publicId: publicId('cus'),
            userId: user.id,
            fullName: name,
            phoneEncrypted: phone.encrypted,
            phoneHash: phone.hash,
            phoneLast4: phone.last4,
          },
          include: { user: true },
        });
        await this.audit.record(
          {
            actorId: user.id,
            action: 'customer.registered',
            entityType: 'customer',
            entityId: c.id,
            ip: ci.ip,
            requestId: ci.requestId,
          },
          tx,
        );
        return c;
      });
    }
    // Enquiries made with this (now verified) number before signing in belong to this customer.
    await this.prisma.lead.updateMany({
      where: { phoneHash: phone.hash, customerId: null },
      data: { customerId: customer.id },
    });
    await this.prisma.application.updateMany({
      where: { customerId: null, lead: { customerId: customer.id } },
      data: { customerId: customer.id },
    });
    const tokens = await this.auth.issueSession(customer.userId, 'CUSTOMER', ci, null);
    await this.prisma.authenticationEvent.create({
      data: {
        event: 'CUSTOMER_LOGIN',
        userId: customer.userId,
        ip: ci.ip,
        userAgent: ci.userAgent,
      },
    });
    return { tokens, customer: { publicId: customer.publicId, isNew } };
  }

  assertName(name?: string): void {
    if (name !== undefined && (name.length < 2 || name.length > 100))
      throw new BadRequestException('Invalid name');
  }
}
