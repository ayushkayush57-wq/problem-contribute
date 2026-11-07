import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { LenderKind } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DiscoveryService, slugify } from './discovery.service';

const URL_OPTS = { protocols: ['https'], require_protocol: true };
class LenderProfileDto {
  @IsOptional() @IsEnum(LenderKind) lenderKind?: LenderKind;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsUrl(URL_OPTS) websiteUrl?: string;
  @IsOptional() @IsString() @MaxLength(100) rbiLicenceNo?: string;
  @IsOptional() @IsString() @MaxLength(100) irdaiRegNo?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  cities?: string[];
  @IsOptional() @IsString() @MaxLength(120) grievanceOfficerName?: string;
  @IsOptional() @IsEmail() grievanceOfficerEmail?: string;
  @IsOptional() @IsString() @MaxLength(30) grievanceOfficerPhone?: string;
  @IsOptional() @IsString() @MaxLength(30) customerCarePhone?: string;
  @IsOptional() @IsEmail() customerCareEmail?: string;
  @IsOptional() @IsUrl(URL_OPTS) customerCareUrl?: string;
}

const SELECT = {
  id: true,
  publicId: true,
  displayName: true,
  status: true,
  lenderKind: true,
  description: true,
  websiteUrl: true,
  rbiLicenceNo: true,
  irdaiRegNo: true,
  cities: true,
  grievanceOfficerName: true,
  grievanceOfficerEmail: true,
  grievanceOfficerPhone: true,
  customerCarePhone: true,
  customerCareEmail: true,
  customerCareUrl: true,
  updatedAt: true,
} as const;

/** Edit the public lender profile (contact/grievance/licence/coverage). Rate and product data stay in the catalogue. */
@ApiTags('lender-profile-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/lender-profiles', version: '1' })
export class LenderProfileAdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly discovery: DiscoveryService,
  ) {}

  @Get(':id')
  @RequirePermissions('partners:view')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    const p = await this.prisma.partner.findUnique({ where: { id }, select: SELECT });
    if (!p) throw new NotFoundException();
    return { data: { ...p, publicSlugHint: slugify(p.displayName) } };
  }

  @Patch(':id')
  @RequirePermissions('partners:edit')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LenderProfileDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const exists = await this.prisma.partner.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new NotFoundException();
    const p = await this.prisma.$transaction(async (tx) => {
      const r = await tx.partner.update({ where: { id }, data: dto, select: SELECT });
      await this.audit.record(
        {
          actorId: u.id,
          action: 'partner.profile_updated',
          entityType: 'partner',
          entityId: id,
          metadata: { fields: Object.keys(dto) },
          ip: ci.ip,
          requestId: ci.requestId,
        },
        tx,
      );
      return r;
    });
    this.discovery.invalidate();
    return { data: p };
  }
}
