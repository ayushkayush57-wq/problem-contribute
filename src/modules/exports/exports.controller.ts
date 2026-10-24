import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Length,
  ValidateNested,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { ExportsService } from './exports.service';

class FiltersDto {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsIn(['LOAN', 'INSURANCE', 'OTHER']) vertical?: string;
}
class ExportDto {
  @IsIn(['LEADS', 'COMMISSIONS', 'PAYOUTS', 'CONVERSIONS']) kind!: string;
  @IsString() @Length(10, 300) purpose!: string;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => FiltersDto) filters?: FiltersDto;
}

@ApiTags('exports')
@ApiBearerAuth()
@Controller({ path: 'admin/exports', version: '1' })
export class ExportsController {
  constructor(private readonly svc: ExportsService) {}

  @Post()
  @RequirePermissions('data:export')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async request(@Body() dto: ExportDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const j = await this.svc.request(dto.kind, dto.purpose, dto.filters ?? {}, u.id, ci);
    return { data: { id: j.id, status: j.status, containsPii: j.containsPii } };
  }

  @Get()
  @RequirePermissions('data:export')
  async list(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.list(u.id) };
  }

  @Get(':id/download-url')
  @RequirePermissions('data:export')
  async url(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.downloadUrl(id, u.id, ci) };
  }
}
