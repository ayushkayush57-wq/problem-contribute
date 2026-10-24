import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { CampaignStatus, ConversionType } from '../../generated/prisma/client';
import { LinkEvents } from '../../common/hooks/hooks.module';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { CampaignsService } from './campaigns.service';

class CampaignDto {
  @Matches(/^[A-Z0-9][A-Z0-9_-]{2,30}$/) code!: string;
  @IsString() @Length(3, 150) name!: string;
  @IsOptional() @IsString() @MaxLength(3000) description?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @Type(() => Date) @IsDate() startsAt!: Date;
  @Type(() => Date) @IsDate() endsAt!: Date;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  geo?: string[];
  @IsOptional() @IsString() @MaxLength(500) audience?: string;
  @IsOptional() @IsBoolean() requiresContentApproval?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(365) attributionWindowDays?: number;
  @IsOptional() @IsIn(['FIRST_TOUCH', 'LAST_TOUCH']) attributionModel?:
    'FIRST_TOUCH' | 'LAST_TOUCH';
  @IsOptional() @IsEnum(ConversionType) qualifyingEvent?: ConversionType;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000_000) budgetMinor?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000_000) maxConversions?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) dailyConversionCap?: number;
  @IsOptional() @IsString() @MaxLength(5000) promoTerms?: string;
  @IsOptional() @IsString() @MaxLength(5000) complianceNotes?: string;
}
class UpdateCampaignDto {
  @IsOptional() @IsString() @Length(3, 150) name?: string;
  @IsOptional() @IsString() @MaxLength(3000) description?: string;
  @IsOptional() @Type(() => Date) @IsDate() startsAt?: Date;
  @IsOptional() @Type(() => Date) @IsDate() endsAt?: Date;
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) geo?: string[];
  @IsOptional() @IsBoolean() requiresContentApproval?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(365) attributionWindowDays?: number;
  @IsOptional() @IsIn(['FIRST_TOUCH', 'LAST_TOUCH']) attributionModel?:
    'FIRST_TOUCH' | 'LAST_TOUCH';
  @IsOptional() @IsEnum(ConversionType) qualifyingEvent?: ConversionType;
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000_000_000) budgetMinor?: number;
  @IsOptional() @IsInt() @Min(1) maxConversions?: number;
  @IsOptional() @IsInt() @Min(1) dailyConversionCap?: number;
  @IsOptional() @IsString() @MaxLength(5000) promoTerms?: string;
  @IsOptional() @IsString() @MaxLength(5000) complianceNotes?: string;
}
class ProductsDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) productIds!: string[];
}
class LandingDto {
  // A leading "//" would be a protocol-relative URL (open redirect), so the second character may not be "/".
  @Matches(/^\/(?!\/)[A-Za-z0-9\-._~/%]{0,200}$/, { message: 'path must be an internal path' })
  path!: string;
  @IsString() @Length(2, 100) label!: string;
}
class CreativeDto {
  @IsIn(['BANNER', 'BRIEF', 'COPY', 'VIDEO']) kind!: string;
  @IsString() @Length(2, 100) title!: string;
  @IsString() @Length(1, 2000) ref!: string;
  @IsOptional() @IsBoolean() approved?: boolean;
}
class ReasonDto {
  @IsOptional() @IsString() @Length(3, 300) reason?: string;
}
class InviteDto {
  @IsUUID() publisherId!: string;
  @IsOptional() @IsObject() terms?: Record<string, never>;
}
class DecideDto {
  @IsIn(['APPROVED', 'REJECTED', 'REMOVED']) decision!: 'APPROVED' | 'REJECTED' | 'REMOVED';
  @IsOptional() @IsObject() terms?: Record<string, never>;
}
class ReviewDto {
  @IsIn(['APPROVED', 'REJECTED', 'REVISION_REQUESTED']) verdict!:
    'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}
class ListQuery {
  @IsOptional() @IsEnum(CampaignStatus) status?: CampaignStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

class LinksQuery {
  @IsOptional() @IsIn(['ACTIVE', 'REVOKED']) status?: 'ACTIVE' | 'REVOKED';
  @IsOptional() @IsUUID() publisherId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@ApiTags('campaigns-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/campaigns', version: '1' })
export class CampaignsAdminController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly prisma: PrismaService,
    private readonly linkEvents: LinkEvents,
  ) {}

  @Get()
  @RequirePermissions('campaigns:view')
  async list(@Query() q: ListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where = { status: q.status };
    const [data, total] = await Promise.all([
      this.prisma.campaign.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.campaign.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  @Post()
  @RequirePermissions('campaigns:create')
  async create(@Body() dto: CampaignDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.campaigns.create(dto, u.id, ci) };
  }

  @Get(':id')
  @RequirePermissions('campaigns:view')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.campaigns.get(id) };
  }

  @Patch(':id')
  @RequirePermissions('campaigns:create')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCampaignDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.campaigns.update(id, dto, u.id, ci) };
  }

  @Put(':id/products')
  @RequirePermissions('campaigns:create')
  async products(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProductsDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.campaigns.setProducts(id, dto.productIds, u.id);
    return { data: { ok: true } };
  }

  @Post(':id/landing-pages')
  @RequirePermissions('campaigns:create')
  async landing(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LandingDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.campaigns.addLanding(id, dto, u.id) };
  }

  @Post(':id/creatives')
  @RequirePermissions('campaigns:create')
  async creative(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreativeDto) {
    return { data: await this.campaigns.addCreative(id, dto) };
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermissions('campaigns:create')
  async submit(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.campaigns.transition(id, 'PENDING_APPROVAL', u.id, ci) };
  }
  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('campaigns:approve')
  @RequireStepUp()
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.campaigns.approve(id, u.id, ci) };
  }
  @Post(':id/send-back')
  @HttpCode(200)
  @RequirePermissions('campaigns:approve')
  async sendBack(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.campaigns.transition(id, 'DRAFT', u.id, ci, dto.reason) };
  }
  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions('campaigns:edit')
  async pause(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.campaigns.transition(id, 'PAUSED', u.id, ci, dto.reason) };
  }
  @Post(':id/resume')
  @HttpCode(200)
  @RequirePermissions('campaigns:edit')
  async resume(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.campaigns.transition(id, 'ACTIVE', u.id, ci) };
  }
  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('campaigns:edit')
  @RequireStepUp()
  async cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.campaigns.transition(id, 'CANCELLED', u.id, ci, dto.reason) };
  }
  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermissions('campaigns:edit')
  async archive(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.campaigns.transition(id, 'ARCHIVED', u.id, ci) };
  }

  // ── participants ──
  @Get(':id/participants')
  @RequirePermissions('campaigns:view')
  async participants(@Param('id', ParseUUIDPipe) id: string) {
    return {
      data: await this.prisma.campaignParticipant.findMany({
        where: { campaignId: id },
        include: {
          publisher: { select: { publicId: true, displayName: true, type: true, status: true } },
          submissions: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
    };
  }
  /** Tracking links of a campaign with per-link click counts. */
  @Get(':id/links')
  @RequirePermissions('campaigns:view')
  async links(@Param('id', ParseUUIDPipe) id: string, @Query() q: LinksQuery) {
    const campaign = await this.prisma.campaign.findUnique({ where: { id }, select: { id: true } });
    if (!campaign) throw new NotFoundException();
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where = {
      campaignId: id,
      ...(q.status ? { status: q.status } : {}),
      ...(q.publisherId ? { publisherId: q.publisherId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.trackingLink.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { publisher: { select: { publicId: true, displayName: true } } },
      }),
      this.prisma.trackingLink.count({ where }),
    ]);
    const counts = rows.length
      ? await this.prisma.clickEvent.groupBy({
          by: ['linkId', 'klass'],
          where: { linkId: { in: rows.map((r) => r.id) } },
          _count: { _all: true },
        })
      : [];
    const clicks = (linkId: string, valid?: boolean) =>
      counts
        .filter((c) => c.linkId === linkId && (!valid || c.klass === 'VALID'))
        .reduce((n, c) => n + c._count._all, 0);
    return {
      data: rows.map((r) => ({
        id: r.id,
        code: r.publicCode,
        status: r.status,
        publisher: {
          id: r.publisherId,
          publicId: r.publisher.publicId,
          name: r.publisher.displayName,
        },
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
        clicks: clicks(r.id),
        validClicks: clicks(r.id, true),
      })),
      meta: { page, pageSize, total },
    };
  }

  @Post(':id/participants')
  @RequirePermissions('campaigns:participants')
  async invite(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InviteDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.campaigns.invite(id, dto.publisherId, dto.terms, u.id) };
  }
  @Post('participants/:participantId/decision')
  @HttpCode(200)
  @RequirePermissions('campaigns:participants')
  async decide(
    @Param('participantId', ParseUUIDPipe) pid: string,
    @Body() dto: DecideDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.campaigns.decide(pid, dto.decision, u.id, dto.terms) };
  }
  @Post('content/:submissionId/review')
  @HttpCode(200)
  @RequirePermissions('content:review')
  async review(
    @Param('submissionId', ParseUUIDPipe) sid: string,
    @Body() dto: ReviewDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.campaigns.reviewContent(sid, dto.verdict, dto.notes, u.id);
    return { data: { ok: true } };
  }
  @Delete('links/:linkId')
  @HttpCode(200)
  @RequirePermissions('campaigns:participants')
  async revokeLink(
    @Param('linkId', ParseUUIDPipe) linkId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const r = await this.prisma.trackingLink.updateMany({
      where: { id: linkId, status: 'ACTIVE' },
      data: { status: 'REVOKED' },
    });
    if (r.count !== 1) throw new NotFoundException();
    this.linkEvents.changed();
    void u;
    void ci;
    return { data: { ok: true } };
  }
}
