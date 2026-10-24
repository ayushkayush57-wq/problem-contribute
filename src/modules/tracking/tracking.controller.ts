import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
  RequireStepUp,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { ConversionStatus, ConversionType } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { ConversionsService } from './conversions.service';
import { TrackingService } from './tracking.service';

const COOKIE_VID = 'fin_vid';

@ApiTags('tracking')
@Controller({ version: VERSION_NEUTRAL })
export class RedirectController {
  constructor(private readonly tracking: TrackingService) {}

  /**
   * Public tracking redirect. The destination comes only from the stored campaign landing page,
   * never from the query string, so it cannot be used as an open redirect.
   */
  @Public()
  @Get('r/:code')
  @Throttle({
    default: { limit: () => Number(process.env.THROTTLE_REDIRECT_PER_MINUTE ?? 600), ttl: 60_000 },
  })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @Header('Referrer-Policy', 'no-referrer-when-downgrade')
  async go(@Param('code') code: string, @Req() req: Request, @Res() res: Response) {
    const fallback = new URL(
      '/',
      process.env.PUBLIC_BASE_URL ?? 'http://localhost:3000',
    ).toString();
    if (!/^[A-Za-z0-9]{8,16}$/.test(code)) return res.redirect(302, fallback);
    const link = await this.tracking.resolve(code);
    if (!link) return res.redirect(302, fallback);
    if (req.method === 'HEAD') return res.redirect(302, this.tracking.destination(link, 'preview'));

    // First-party visitor id only with explicit tracking consent and no Global Privacy Control signal.
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const consented = cookies.fin_cc === '1' && req.headers['sec-gpc'] !== '1';
    let visitorId: string | undefined;
    if (consented) {
      visitorId =
        cookies[COOKIE_VID] && /^[A-Za-z0-9_-]{10,40}$/.test(cookies[COOKIE_VID]!)
          ? cookies[COOKIE_VID]
          : undefined;
      if (!visitorId) {
        visitorId = randomBytes(12).toString('base64url');
        res.cookie(COOKIE_VID, visitorId, {
          httpOnly: true,
          sameSite: 'lax',
          secure: process.env.NODE_ENV === 'production',
          maxAge: 90 * 86_400_000,
          path: '/',
        });
      }
    }
    const clickId = this.tracking.recordClick(link, {
      ip: req.ip,
      ua: req.headers['user-agent'],
      referer: req.headers.referer,
      visitorId,
    });
    return res.redirect(302, this.tracking.destination(link, clickId));
  }
}

class RangeQuery {
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
  @IsOptional() @IsUUID() campaignId?: string;
}
/** Own class (not an intersection type) so the global ValidationPipe actually transforms/validates it. */
class AdminRangeQuery extends RangeQuery {
  @IsOptional() @IsUUID() publisherId?: string;
}
class LinkDto {
  @IsUUID() campaignId!: string;
  @IsUUID() landingPageId!: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsObject() utm?: Record<string, string>;
  @IsOptional() @Type(() => Date) @IsDate() expiresAt?: Date;
}
class ApplyDto {
  @IsOptional() @IsString() @MaxLength(1000) pitch?: string;
}
class ContentDto {
  @IsIn(['POST', 'REEL', 'VIDEO', 'ARTICLE', 'STORY', 'OTHER']) kind!: string;
  @IsString() @Length(3, 2000) contentRef!: string;
  @IsBoolean() disclosureIncluded!: boolean;
}
class PublishedDto {
  @IsUrl({ protocols: ['https'], require_protocol: true }) url!: string;
}

function range(q: RangeQuery): { from: Date; to: Date } {
  const to = q.to ?? new Date();
  const from = q.from ?? new Date(to.getTime() - 30 * 86_400_000);
  if (from >= to) throw new BadRequestException('from must be before to');
  if (to.getTime() - from.getTime() > 366 * 86_400_000)
    throw new BadRequestException('Range too large (max 366 days)');
  return { from, to };
}

/** Everything here is scoped by the authenticated publisher. No publisher id is ever accepted from the client. */
@ApiTags('portal')
@ApiBearerAuth()
@UserTypes('AFFILIATE', 'INFLUENCER')
@Controller({ path: 'portal', version: '1' })
export class PortalController {
  constructor(
    private readonly tracking: TrackingService,
    private readonly campaigns: CampaignsService,
    private readonly prisma: PrismaService,
  ) {}

  private async me(u: AuthUser) {
    return this.prisma.publisher.findUniqueOrThrow({ where: { userId: u.id } });
  }

  @Get('campaigns')
  async open(@CurrentUser() u: AuthUser) {
    const p = await this.me(u);
    const rows = await this.prisma.campaign.findMany({
      where: { status: { in: ['ACTIVE', 'SCHEDULED'] }, endsAt: { gt: new Date() } },
      include: {
        landingPages: { select: { id: true, path: true, label: true } },
        products: { select: { productId: true } },
        creatives: { where: { approved: true }, select: { kind: true, title: true, ref: true } },
        participants: { where: { publisherId: p.id }, select: { id: true, status: true } },
      },
      orderBy: { startsAt: 'asc' },
    });
    return {
      data: rows.map((c) => ({
        id: c.id,
        code: c.code,
        name: c.name,
        description: c.description,
        status: c.status,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        requiresContentApproval: c.requiresContentApproval,
        promoTerms: c.promoTerms,
        landingPages: c.landingPages,
        productIds: c.products.map((x) => x.productId),
        creatives: c.creatives,
        myParticipation: c.participants[0] ?? null,
      })),
    };
  }

  @Post('campaigns/:id/apply')
  async apply(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplyDto,
    @CurrentUser() u: AuthUser,
  ) {
    const r = await this.campaigns.apply(id, u.id, dto.pitch);
    return { data: { id: r.id, status: r.status } };
  }

  @Post('participations/:id/content')
  async content(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContentDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.campaigns.submitContent(u.id, id, dto) };
  }

  @Post('content/:id/published-url')
  @HttpCode(200)
  async published(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PublishedDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.campaigns.setPublishedUrl(u.id, id, dto.url) };
  }

  @Post('links')
  @Throttle({
    default: { limit: () => Number(process.env.THROTTLE_LINKS_PER_MINUTE ?? 30), ttl: 60_000 },
  })
  async createLink(@Body() dto: LinkDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.tracking.createLink(u.id, dto, ci) };
  }

  @Get('links')
  async links(@CurrentUser() u: AuthUser) {
    return { data: await this.tracking.mine(u.id) };
  }

  @Delete('links/:id')
  @HttpCode(200)
  async revoke(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.tracking.revoke(u.id, id);
    return { data: { ok: true } };
  }

  @Get('links/:id/qr')
  @Header('Content-Type', 'image/svg+xml')
  @Header('Cache-Control', 'private, max-age=300')
  async qr(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.tracking.qr(u.id, id);
  }

  @Get('reports/summary')
  async summary(@Query() q: RangeQuery, @CurrentUser() u: AuthUser) {
    const p = await this.me(u);
    const { from, to } = range(q);
    return {
      data: await this.tracking.summary({ publisherId: p.id, campaignId: q.campaignId }, from, to),
    };
  }

  /** Own attributed leads, no personal data: reference, status in publisher terms, dates only. */
  @Get('reports/leads')
  async leads(@Query() q: RangeQuery, @CurrentUser() u: AuthUser) {
    const p = await this.me(u);
    const { from, to } = range(q);
    const rows = await this.prisma.attributionRecord.findMany({
      where: { publisherId: p.id, campaignId: q.campaignId, attributedAt: { gte: from, lt: to } },
      orderBy: { attributedAt: 'desc' },
      take: 500,
      include: { lead: { select: { publicId: true, status: true } } },
    });
    const convs = await this.prisma.conversionEvent.findMany({
      where: { leadId: { in: rows.map((r) => r.leadId) }, publisherId: p.id },
    });
    return {
      data: rows.map((r) => ({
        leadRef: r.lead.publicId,
        attributedAt: r.attributedAt,
        method: r.method,
        flagged: r.fraudFlag ? true : false,
        stage: ['APPROVED_BY_PARTNER', 'DISBURSED', 'POLICY_ISSUED', 'CONVERTED'].includes(
          r.lead.status,
        )
          ? 'CONFIRMED'
          : ['LOST', 'INVALID', 'DUPLICATE', 'REJECTED_BY_PARTNER', 'CLOSED'].includes(
                r.lead.status,
              )
            ? 'CLOSED'
            : 'IN_PROGRESS',
        conversions: convs
          .filter((c) => c.leadId === r.leadId)
          .map((c) => ({
            type: c.type,
            status: c.status,
            reason: c.status === 'VALID' ? null : c.reason,
          })),
      })),
    };
  }
}

class AdminListQuery {
  @IsOptional() @IsUUID() publisherId?: string;
  @IsOptional() @IsUUID() campaignId?: string;
  @IsOptional() @IsEnum(ConversionStatus) status?: ConversionStatus;
  @IsOptional() @IsEnum(ConversionType) type?: ConversionType;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class ReverseDto {
  @IsString() @Length(5, 300) reason!: string;
}

@ApiTags('conversions-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class ConversionsAdminController {
  constructor(
    private readonly conversions: ConversionsService,
    private readonly tracking: TrackingService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('conversions')
  @RequirePermissions('conversions:view')
  async list(@Query() q: AdminListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const [data, total] = await this.conversions.list({ ...q, page, pageSize });
    return { data, meta: { page, pageSize, total } };
  }

  @Post('conversions/:id/reverse')
  @HttpCode(200)
  @RequirePermissions('conversions:reverse')
  @RequireStepUp()
  async reverse(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReverseDto,
    @CurrentUser() u: AuthUser,
  ) {
    return {
      data: { reversed: await this.conversions.reverse({ id }, dto.reason, u.id, 'ADMIN') },
    };
  }

  @Get('attribution-report')
  @RequirePermissions('conversions:view')
  async report(@Query() q: AdminRangeQuery) {
    const { from, to } = range(q);
    return {
      data: await this.tracking.summary(
        { publisherId: q.publisherId, campaignId: q.campaignId },
        from,
        to,
      ),
    };
  }

  @Get('attribution/:leadId')
  @RequirePermissions('conversions:view')
  async evidence(@Param('leadId', ParseUUIDPipe) leadId: string) {
    const a = await this.prisma.attributionRecord.findUnique({ where: { leadId } });
    const c = await this.prisma.conversionEvent.findMany({ where: { leadId } });
    return { data: { attribution: a, conversions: c } };
  }
}
