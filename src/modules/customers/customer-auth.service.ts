import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { ClientCtx } from '../../common/decorators/auth.decorators';
import { safeEqual } from '../../common/crypto/crypto.service';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { EMAIL_PROVIDERS, EmailPort, SMS_PORT, SmsPort } from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';

const OTP_TTL_MS = 5 * 60_000;
const COOLDOWN_MS = 30_000;
const MAX_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
/**
 * Outside production, the SMS OTP is this fixed value so testers can sign in without a real SMS. It is NEVER used
 * when NODE_ENV=production, so a real deployment always issues a random one-time code, and it is never used for
 * emailed codes (CUSTOMER_OTP_CHANNEL=email), which are always random. The rest of the flow (expiry, attempt cap,
 * single-use, hashing) is identical either way.
 */
const DEV_OTP = '123456';
const isProd = () => process.env.NODE_ENV === 'production';
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** What the customer typed: mobile (sign-in / sign-up) and/or email (email channel). */
export interface OtpIdentity {
  phone?: string;
  email?: string;
}
type Phone = ReturnType<PiiService['phone']>;
/** Where a code goes and the key its challenge is stored under (otp_challenges.phone_hash holds any identity key). */
type Target =
  | { mode: 'sms'; key: string; phone: Phone }
  | { mode: 'phone-email'; key: string; phone: Phone; email: string }
  | { mode: 'email'; key: string; email: string; customerId: string | null };

export function maskEmail(email: string): string {
  const [user = '', domain = ''] = email.split('@');
  return `${user.slice(0, 2)}${'*'.repeat(Math.max(3, user.length - 2))}@${domain}`;
}

@Injectable()
export class CustomerAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    @Inject(SMS_PORT) private readonly sms: SmsPort,
    @Inject(EMAIL_PROVIDERS) private readonly email: EmailPort[],
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  get channel(): 'sms' | 'email' {
    return this.env.CUSTOMER_OTP_CHANNEL;
  }

  private codeHash(key: string, code: string): string {
    return this.pii.blindIndex(`otp:${key}:${code}`);
  }

  private normEmail(raw?: string): string | undefined {
    const e = raw?.trim().toLowerCase();
    if (!e) return undefined;
    if (!EMAIL_RE.test(e) || e.length > 254) throw new BadRequestException('Invalid email address');
    return e;
  }

  /**
   * Resolves where the code goes. Email channel rules:
   *  - mobile + email: an existing customer's code goes to the email on their account (never to a newly typed one, so
   *    typing someone else's number cannot redirect their code); a new number gets it at the typed email.
   *  - email alone ("sign in with email" / forgot): the customer registered with that email, if any.
   */
  private async resolve(id: OtpIdentity): Promise<Target> {
    if (this.channel === 'sms') {
      if (!id.phone) throw new BadRequestException('Invalid mobile number');
      const phone = this.pii.phone(id.phone);
      return { mode: 'sms', key: phone.hash, phone };
    }
    if (id.phone) {
      const phone = this.pii.phone(id.phone);
      const existing = await this.prisma.customer.findUnique({
        where: { phoneHash: phone.hash },
        select: { emailEncrypted: true },
      });
      const stored = existing?.emailEncrypted
        ? this.pii.decrypt(existing.emailEncrypted)
        : undefined;
      const email = stored ?? this.normEmail(id.email);
      if (!email) throw new BadRequestException('Enter your email address');
      const emailHash = this.pii.blindIndex(email);
      if (!existing) {
        const taken = await this.prisma.customer.findFirst({
          where: { emailHash, anonymizedAt: null },
          select: { id: true },
        });
        if (taken)
          throw new BadRequestException(
            'This email is already linked to another account. Sign in with your email instead.',
          );
      }
      return {
        mode: 'phone-email',
        key: this.pii.blindIndex(`otp-pe:${phone.hash}:${emailHash}`),
        phone,
        email,
      };
    }
    const email = this.normEmail(id.email);
    if (!email) throw new BadRequestException('Enter your email address');
    const emailHash = this.pii.blindIndex(email);
    const customer = await this.prisma.customer.findFirst({
      where: { emailHash, anonymizedAt: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return {
      mode: 'email',
      key: this.pii.blindIndex(`otp-e:${emailHash}`),
      email,
      customerId: customer?.id ?? null,
    };
  }

  private async sendEmailCode(to: string, code: string, idempotencyKey: string): Promise<void> {
    const subject = `${code} is your Fincaploan sign-in code`;
    const text = `Your Fincaploan sign-in code is ${code}. It expires in 5 minutes.\n\nIf you did not try to sign in, ignore this email. Fincaploan will never ask you for this code.`;
    const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:24px;color:#0a1633">
<h2 style="margin:0 0 12px">Your sign-in code</h2>
<p style="margin:0 0 16px;color:#4a5675">Use this code to sign in to Fincaploan. It expires in 5 minutes.</p>
<p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:0 0 16px">${code}</p>
<p style="margin:0;color:#6b7694;font-size:13px">If you did not try to sign in, ignore this email. Fincaploan will never ask you for this code.</p>
</div>`;
    let last: unknown;
    for (const p of this.email) {
      try {
        await p.send(to, subject, html, text, { idempotencyKey });
        return;
      } catch (e) {
        last = e;
      }
    }
    throw last ?? new ServiceUnavailableException('Email could not be sent');
  }

  /** Always answers the same way whether or not the number/email is registered (no enumeration). */
  async requestOtp(
    id: OtpIdentity,
    ci: ClientCtx,
  ): Promise<{ expiresInSeconds: number; channel: 'sms' | 'email'; sentTo?: string }> {
    const t = await this.resolve(id);
    const now = Date.now();
    const recent = await this.prisma.otpChallenge.findMany({
      where: { phoneHash: t.key, createdAt: { gt: new Date(now - 3_600_000) } },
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
    const reply = {
      expiresInSeconds: OTP_TTL_MS / 1000,
      channel: this.channel,
      ...(t.mode === 'sms' ? {} : { sentTo: maskEmail(t.email) }),
    };
    // unknown email: same answer, nothing sent
    if (t.mode === 'email' && !t.customerId) return reply;

    const code = t.mode === 'sms' && !isProd() ? DEV_OTP : String(randomInt(100_000, 1_000_000));
    const ch = await this.prisma.otpChallenge.create({
      data: {
        phoneHash: t.key,
        codeHash: this.codeHash(t.key, code),
        expiresAt: new Date(now + OTP_TTL_MS),
        ip: ci.ip,
      },
    });
    try {
      if (t.mode === 'sms')
        await this.sms.sendOtp(t.phone.normalized, code, { idempotencyKey: ch.id });
      else await this.sendEmailCode(t.email, code, ch.id);
    } catch (e) {
      // An undelivered code must not stay valid, and a provider outage must not burn the user's hourly quota.
      await this.prisma.otpChallenge.delete({ where: { id: ch.id } }).catch(() => undefined);
      throw e; // adapters throw generic 502/503 errors that carry no provider detail
    }
    return reply;
  }

  async verifyOtp(id: OtpIdentity, code: string, name: string | undefined, ci: ClientCtx) {
    const t = await this.resolve(id);
    if (t.mode === 'email' && !t.customerId)
      throw new UnauthorizedException('Invalid or expired code');
    const ch = await this.prisma.otpChallenge.findFirst({
      where: { phoneHash: t.key, consumedAt: null, expiresAt: { gt: new Date() } },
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
    if (!safeEqual(ch.codeHash, this.codeHash(t.key, code))) {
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

    let customer =
      t.mode === 'email'
        ? await this.prisma.customer.findUnique({
            where: { id: t.customerId! },
            include: { user: true },
          })
        : await this.prisma.customer.findUnique({
            where: { phoneHash: t.phone.hash },
            include: { user: true },
          });
    let isNew = false;
    if (customer?.anonymizedAt) throw new UnauthorizedException('Invalid or expired code');
    if (customer && customer.user.status !== 'ACTIVE')
      throw new UnauthorizedException('Account unavailable');
    if (!customer && t.mode === 'email') throw new UnauthorizedException('Invalid or expired code');
    if (customer && t.mode === 'phone-email' && !customer.emailEncrypted) {
      // an account from before email sign-in: the code just proved this email, so it becomes the account's email
      await this.prisma.customer.update({
        where: { id: customer.id },
        data: {
          emailEncrypted: this.pii.encrypt(t.email),
          emailHash: this.pii.blindIndex(t.email),
        },
      });
    }
    if (!customer && t.mode !== 'email') {
      isNew = true;
      const phone = t.phone;
      const email = t.mode === 'phone-email' ? t.email : undefined;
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
            ...(email
              ? { emailEncrypted: this.pii.encrypt(email), emailHash: this.pii.blindIndex(email) }
              : {}),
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
    if (!customer) throw new UnauthorizedException('Invalid or expired code');
    // Enquiries made with this number before signing in belong to this customer, but only when the code proved the
    // number itself (SMS). With emailed codes the number is unverified, so earlier enquiries stay unlinked.
    if (t.mode === 'sms') {
      await this.prisma.lead.updateMany({
        where: { phoneHash: t.phone.hash, customerId: null },
        data: { customerId: customer.id },
      });
      await this.prisma.application.updateMany({
        where: { customerId: null, lead: { customerId: customer.id } },
        data: { customerId: customer.id },
      });
    }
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
