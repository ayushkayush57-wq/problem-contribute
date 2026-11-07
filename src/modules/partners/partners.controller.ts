import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEmail,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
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
import {
  IntegrationMode,
  LenderKind,
  PartnerStatus,
  PartnerType,
} from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AccessControlService } from '../access-control/access-control.service';
import { partnerView, PartnersService } from './partners.service';

/** Public lender profile (RBI/IRDAI disclosures). All optional; shown on product pages only when supplied. */
class LenderProfileDto {
  @IsOptional() @IsEnum(LenderKind) lenderKind?: LenderKind;
  @IsOptional() @IsString() @MaxLength(60) rbiLicenceNo?: string;
  @IsOptional() @IsString() @MaxLength(60) irdaiRegNo?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(300)
  websiteUrl?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  cities?: string[];
  @IsOptional() @IsString() @MaxLength(100) grievanceOfficerName?: string;
  @IsOptional() @IsEmail() grievanceOfficerEmail?: string;
  @IsOptional() @Matches(/^\+?[0-9 -]{6,20}$/) grievanceOfficerPhone?: string;
  @IsOptional() @Matches(/^\+?[0-9 -]{4,20}$/) customerCarePhone?: string;
  @IsOptional() @IsEmail() customerCareEmail?: string;
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(300)
  customerCareUrl?: string;
  @IsOptional() @IsUUID() logoMediaId?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(5) ratingValue?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100000000) ratingCount?: number;
  @IsOptional() @IsString() @MaxLength(200) ratingSource?: string;
  @IsOptional() @Type(() => Date) @IsDate() ratingAsOf?: Date;
}
class CreatePartnerDto extends LenderProfileDto {
  @IsString() @Length(2, 200) legalName!: string;
  @IsString() @Length(2, 100) displayName!: string;
  @IsEnum(PartnerType) type!: PartnerType;
  @IsOptional() @IsString() @MaxLength(100) contactName?: string;
  @IsOptional() @IsEmail() contactEmail?: string;
  @IsOptional() @Matches(/^\+?[0-9]{8,15}$/) contactPhone?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @Matches(/^[A-Za-z0-9 _-]{2,40}$/, { each: true })
  coverage?: string[];
  @IsOptional() @IsString() @MaxLength(2000) internalNotes?: string;
}
class UpdatePartnerDto extends LenderProfileDto {
  @IsOptional() @IsString() @Length(2, 200) legalName?: string;
  @IsOptional() @IsString() @Length(2, 100) displayName?: string;
  @IsOptional() @IsString() @MaxLength(100) contactName?: string;
  @IsOptional() @IsEmail() contactEmail?: string;
  @IsOptional() @Matches(/^\+?[0-9]{8,15}$/) contactPhone?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @Matches(/^[A-Za-z0-9 _-]{2,40}$/, { each: true })
  coverage?: string[];
  @IsOptional() @IsString() @MaxLength(2000) internalNotes?: string;
}
class ReasonDto {
  @IsOptional() @IsString() @Length(5, 500) reason?: string;
}
class ContractDto {
  @IsString() @Length(2, 80) reference!: string;
  @Type(() => Date) @IsDate() effectiveFrom!: Date;
  @IsOptional() @Type(() => Date) @IsDate() effectiveTo?: Date;
  @IsOptional() @IsObject() terms?: Record<string, never>;
  @IsOptional() @IsString() @MaxLength(300) documentRef?: string;
}
class IntegrationDto {
  @Matches(/^[a-z][a-z0-9_-]{1,40}$/) adapter!: string;
  @IsEnum(IntegrationMode) mode!: IntegrationMode;
  @IsOptional() @IsObject() config?: Record<string, never>;
  @IsOptional() @Matches(/^[A-Za-z0-9/_.:-]{3,200}$/) secretRef?: string;
  @IsOptional() @IsString() @Length(24, 200) webhookSecret?: string;
}
class OfferDto {
  @IsBoolean() approved!: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) dailyCap?: number;
  @IsOptional() @IsObject() terms?: Record<string, never>;
}
class ListQuery {
  @IsOptional() @IsEnum(PartnerType) type?: PartnerType;
  @IsOptional() @IsEnum(PartnerStatus) status?: PartnerStatus;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@ApiTags('partners')
@ApiBearerAuth()
@Controller({ path: 'admin/partners', version: '1' })
export class PartnersController {
  constructor(
    private readonly partners: PartnersService,
    private readonly prisma: PrismaService,
    private readonly ac: AccessControlService,
  ) {}

  @Get()
  @RequirePermissions('partners:view')
  async list(@Query() q: ListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where = {
      type: q.type,
      status: q.status,
      ...(q.q
        ? {
            OR: [
              { legalName: { contains: q.q, mode: 'insensitive' as const } },
              { displayName: { contains: q.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.partner.findMany({
        where,
        select: partnerView,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.partner.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  @Post()
  @RequirePermissions('partners:create')
  async create(
    @Body() dto: CreatePartnerDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.partners.create(dto, u.id, ci) };
  }

  @Get(':id')
  @RequirePermissions('partners:view')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.partners.get(id) };
  }

  @Patch(':id')
  @RequirePermissions('partners:edit')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePartnerDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.partners.update(id, dto, u.id, ci) };
  }

  @Post(':id/submit-review')
  @HttpCode(200)
  @RequirePermissions('partners:edit')
  async submit(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.partners.transition(id, 'PENDING_REVIEW', u.id, ci) };
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('partners:approve')
  @RequireStepUp()
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.partners.transition(id, 'APPROVED', u.id, ci) };
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermissions('partners:approve')
  @RequireStepUp()
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.partners.transition(id, 'REJECTED', u.id, ci, dto.reason) };
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @RequirePermissions('partners:suspend')
  @RequireStepUp()
  async suspend(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.partners.transition(id, 'SUSPENDED', u.id, ci, dto.reason) };
  }

  /** SUSPENDED -> APPROVED. Needs partners:approve, not just suspend. */
  @Post(':id/reinstate')
  @HttpCode(200)
  @RequirePermissions('partners:approve')
  @RequireStepUp()
  async reinstate(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.partners.transition(id, 'APPROVED', u.id, ci) };
  }

  @Post(':id/archive')
  @HttpCode(200)
  @RequirePermissions('partners:suspend')
  @RequireStepUp()
  async archive(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.partners.transition(id, 'ARCHIVED', u.id, ci) };
  }

  @Post(':id/contracts')
  @RequirePermissions('partners:edit')
  async contract(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContractDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.partners.addContract(id, dto, u.id, ci) };
  }

  @Put(':id/integrations/:kind')
  @RequirePermissions('credentials:manage')
  @RequireStepUp()
  async configure(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kind') kind: string,
    @Body() dto: IntegrationDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: await this.partners.configureIntegration(id, kind.toUpperCase(), dto, u.id, ci),
    };
  }

  @Post(':id/integrations/:kind/activate')
  @HttpCode(200)
  @RequirePermissions('integrations:activate')
  @RequireStepUp()
  async activate(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kind') kind: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const live = (await this.ac.permissionsOf(u.id)).has('integrations:activate_live');
    return {
      data: await this.partners.activateIntegration(id, kind.toUpperCase(), u.id, live, ci),
    };
  }

  @Delete(':id/integrations/:kind/activate')
  @HttpCode(200)
  @RequirePermissions('integrations:activate')
  async deactivate(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('kind') kind: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.partners.deactivateIntegration(id, kind.toUpperCase(), u.id, ci);
    return { data: { ok: true } };
  }

  /** Approving an offer requires partners:approve; withdrawing only partners:edit. */
  @Put(':id/products/:productId')
  @RequirePermissions('partners:edit')
  async offer(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: OfferDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (dto.approved && !(await this.ac.permissionsOf(u.id)).has('partners:approve')) {
      throw new ForbiddenException('partners:approve required to approve an offer');
    }
    return { data: await this.partners.setOffer(id, productId, dto, u.id, ci) };
  }
}
