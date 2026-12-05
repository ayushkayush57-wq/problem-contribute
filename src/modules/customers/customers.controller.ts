import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { excludeSamples } from '../../common/sample-products';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Throttle } from '@nestjs/throttler';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import type { Response } from 'express';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { PiiService } from '../../common/crypto/pii.service';
import { AuthUser } from '../../common/types/auth-user';
import { PrivacyRequestType } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from '../consent/consent.service';
import { ReferralsService } from '../cx/referrals.service';
import { CustomerAuthService } from './customer-auth.service';

const limit = (): number => Number(process.env.THROTTLE_LOGIN_PER_MINUTE ?? 10);
const COOKIE = 'refresh_token';
const PHONE = /^[+0-9][0-9 ()-]{7,17}$/;

/** SMS channel: phone. Email channel: phone + email (sign-in / sign-up) or email alone (sign in with email). */
class OtpRequestDto {
  @IsOptional() @Matches(PHONE) phone?: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
}
class OtpVerifyDto extends OtpRequestDto {
  @Matches(/^\d{6}$/) code!: string;
  @IsOptional() @IsString() @Length(2, 100) name?: string;
  /** Optional friend's referral code, applied only when this verification creates the account. */
  @IsOptional() @Matches(/^[A-Za-z0-9]{9}$/) referralCode?: string;
}
class UpdateProfileDto {
  @IsOptional() @IsString() @Length(2, 100) fullName?: string;
  @IsOptional() @IsString() @Length(2, 80) city?: string;
  @IsOptional() @IsEmail() email?: string;
}
class ConsentDto {
  @Matches(/^[A-Z][A-Z0-9_]{2,60}$/) purpose!: string;
  @IsBoolean() granted!: boolean;
  @IsInt() @Min(1) version!: number;
}
class PrivacyDto {
  @IsEnum(PrivacyRequestType) type!: PrivacyRequestType;
  @IsOptional() @IsString() @MaxLength(1000) details?: string;
}

@ApiTags('customer-auth')
@Controller({ path: 'customer/auth', version: '1' })
export class CustomerAuthController {
  constructor(
    private readonly svc: CustomerAuthService,
    private readonly referrals: ReferralsService,
    private readonly prisma: PrismaService,
  ) {}

  /** Tells the sign-in page whether codes are texted or emailed. */
  @Public()
  @Get('options')
  options() {
    return { data: { channel: this.svc.channel } };
  }

  @Public()
  @Post('otp/request')
  @HttpCode(200)
  @Throttle({ default: { limit, ttl: 60_000 } })
  async request(@Body() dto: OtpRequestDto, @ClientInfo() ci: ClientCtx) {
    return {
      data: {
        sent: true,
        ...(await this.svc.requestOtp({ phone: dto.phone, email: dto.email }, ci)),
      },
    };
  }

  @Public()
  @Post('otp/verify')
  @HttpCode(200)
  @Throttle({ default: { limit, ttl: 60_000 } })
  async verify(
    @Body() dto: OtpVerifyDto,
    @ClientInfo() ci: ClientCtx,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.svc.assertName(dto.name);
    const { tokens, customer } = await this.svc.verifyOtp(
      { phone: dto.phone, email: dto.email },
      dto.code,
      dto.name,
      ci,
    );
    if (dto.referralCode && customer.isNew) {
      const row = await this.prisma.customer.findUnique({
        where: { publicId: customer.publicId },
        select: { userId: true },
      });
      if (row) await this.referrals.applyAtSignup(row.userId, dto.referralCode);
    }
    res.cookie(COOKIE, tokens.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/api/v1/auth',
      expires: tokens.refreshExpiresAt,
    });
    return { data: { accessToken: tokens.accessToken, expiresIn: tokens.expiresIn, customer } };
  }
}

@ApiTags('me')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me', version: '1' })
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly consent: ConsentService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  private async customer(u: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { userId: u.id } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  private view(c: Awaited<ReturnType<MeController['customer']>>) {
    return {
      id: c.publicId,
      fullName: c.fullName,
      phone: this.pii.mask(c.phoneLast4),
      email: c.emailEncrypted ? this.pii.decrypt(c.emailEncrypted) : null,
      city: c.city,
      marketingOptIn: c.marketingOptIn,
    };
  }

  @Get() async me(@CurrentUser() u: AuthUser) {
    return { data: this.view(await this.customer(u)) };
  }

  @Patch() async update(
    @Body() dto: UpdateProfileDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.customer(u);
    const updated = await this.prisma.$transaction(async (tx) => {
      const r = await tx.customer.update({
        where: { id: c.id },
        data: {
          fullName: dto.fullName,
          city: dto.city,
          ...(dto.email
            ? {
                emailEncrypted: this.pii.encrypt(dto.email),
                emailHash: this.pii.blindIndex(dto.email),
              }
            : {}),
        },
      });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'customer.profile_updated',
          entityType: 'customer',
          entityId: c.id,
          metadata: { fields: Object.keys(dto) },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
      return r;
    });
    return { data: this.view(updated) };
  }

  @Get('consents') async consents(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.consentRecord.findMany({
      where: { subjectType: 'USER', subjectId: u.id },
      orderBy: { createdAt: 'desc' },
      include: { version: { select: { purpose: true, version: true } } },
    });
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (!latest.has(r.version.purpose)) latest.set(r.version.purpose, r);
    return {
      data: [...latest.values()].map((r) => ({
        purpose: r.version.purpose,
        version: r.version.version,
        granted: r.granted,
        at: r.createdAt,
      })),
    };
  }

  /** Records against the current text version only; a stale version number is refused. */
  @Post('consents') async setConsent(
    @Body() dto: ConsentDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const cur = await this.consent.currentVersion(dto.purpose);
    if (!cur) throw new NotFoundException('Unknown consent purpose');
    if (cur.version !== dto.version)
      throw new ConflictException({
        message: 'Consent text has changed',
        currentVersion: cur.version,
      });
    const c = await this.customer(u);
    await this.consent.record('USER', u.id, dto.purpose, dto.granted, 'WEB', ci);
    if (dto.purpose === 'MARKETING_COMMS')
      await this.prisma.customer.update({
        where: { id: c.id },
        data: { marketingOptIn: dto.granted },
      });
    return { data: { purpose: dto.purpose, granted: dto.granted, version: cur.version } };
  }

  @Post('privacy-requests') async privacy(
    @Body() dto: PrivacyDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.customer(u);
    const open = await this.prisma.privacyRequest.count({
      where: { customerId: c.id, type: dto.type, status: { in: ['OPEN', 'IN_PROGRESS'] } },
    });
    if (open > 0) throw new ConflictException('You already have an open request of this type');
    const r = await this.prisma.$transaction(async (tx) => {
      const req = await tx.privacyRequest.create({
        data: {
          customerId: c.id,
          type: dto.type,
          details: dto.details,
          dueAt: new Date(Date.now() + 30 * 86_400_000),
        },
      });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'privacy.requested',
          entityType: 'privacy_request',
          entityId: req.id,
          metadata: { type: dto.type },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
      return req;
    });
    return { data: { id: r.id, type: r.type, status: r.status, dueAt: r.dueAt } };
  }

  @Get('privacy-requests') async myPrivacy(@CurrentUser() u: AuthUser) {
    const c = await this.customer(u);
    return {
      data: await this.prisma.privacyRequest.findMany({
        where: { customerId: c.id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          type: true,
          status: true,
          dueAt: true,
          createdAt: true,
          completedAt: true,
        },
      }),
    };
  }

  @Get('saved-products') async saved(@CurrentUser() u: AuthUser) {
    const c = await this.customer(u);
    const rows = await this.prisma.savedProduct.findMany({
      where: { customerId: c.id },
      orderBy: { createdAt: 'desc' },
    });
    const products = await this.prisma.product.findMany({
      where: {
        id: { in: rows.map((r) => r.productId) },
        status: 'PUBLISHED',
        enabled: true,
        ...excludeSamples(this.env),
      },
      select: { slug: true, name: true },
    });
    return { data: products };
  }

  @Put('saved-products/:slug') async save(@Param('slug') slug: string, @CurrentUser() u: AuthUser) {
    const c = await this.customer(u);
    const p = await this.prisma.product.findFirst({
      where: { slug, status: 'PUBLISHED', enabled: true, ...excludeSamples(this.env) },
      select: { id: true },
    });
    if (!p) throw new NotFoundException();
    await this.prisma.savedProduct.upsert({
      where: { customerId_productId: { customerId: c.id, productId: p.id } },
      update: {},
      create: { customerId: c.id, productId: p.id },
    });
    return { data: { ok: true } };
  }

  @Delete('saved-products/:slug') async unsave(
    @Param('slug') slug: string,
    @CurrentUser() u: AuthUser,
  ) {
    const c = await this.customer(u);
    const p = await this.prisma.product.findUnique({ where: { slug }, select: { id: true } });
    if (p)
      await this.prisma.savedProduct.deleteMany({ where: { customerId: c.id, productId: p.id } });
    return { data: { ok: true } };
  }

  @Get('leads') async leads(@CurrentUser() u: AuthUser) {
    const c = await this.customer(u);
    const rows = await this.prisma.lead.findMany({
      where: { customerId: c.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { product: { select: { slug: true, name: true } } },
    });
    return {
      data: rows.map((l) => ({
        id: l.publicId,
        product: l.product,
        status: customerStatus(l.status),
        createdAt: l.createdAt,
      })),
    };
  }

  // GET /me/applications and /me/applications/:id live in modules/cx (TrackerController): product, lender, timeline.
}

/** Customers see a simplified status; internal CRM states (e.g. DUPLICATE, INVALID) are not exposed. */
export function customerStatus(s: string): string {
  if (
    [
      'NEW',
      'CONSENT_PENDING',
      'CONSENT_VERIFIED',
      'QUALIFIED',
      'ASSIGNED',
      'DUPLICATE',
      'INVALID',
    ].includes(s)
  )
    return 'RECEIVED';
  if (['CONTACT_ATTEMPTED', 'CONTACTED', 'FOLLOW_UP_REQUIRED', 'INTERESTED'].includes(s))
    return 'IN_PROGRESS';
  if (
    [
      'PARTNER_SUBMITTED',
      'PARTNER_ACCEPTED',
      'APPLICATION_STARTED',
      'APPLICATION_COMPLETED',
    ].includes(s)
  )
    return 'WITH_PROVIDER';
  if (
    [
      'APPROVED_BY_PARTNER',
      'REJECTED_BY_PARTNER',
      'DISBURSED',
      'POLICY_ISSUED',
      'CONVERTED',
    ].includes(s)
  )
    return s === 'REJECTED_BY_PARTNER' ? 'DECLINED_BY_PROVIDER' : 'PROCESSED';
  return 'CLOSED';
}
