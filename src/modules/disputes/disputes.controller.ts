import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { DisputesService } from './disputes.service';

class RaiseDto {
  @IsString() @MinLength(4) @MaxLength(120) subject!: string;
  @IsString() @MinLength(10) @MaxLength(2000) description!: string;
  @IsOptional() @Matches(/^[A-Za-z0-9_-]{6,40}$/) payoutRef?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  claimedAmountMinor?: number;
}
class ListQuery {
  @IsOptional() @IsIn(['OPEN', 'UNDER_REVIEW', 'UPHELD', 'REJECTED', 'WITHDRAWN']) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class DecisionDto {
  @IsIn(['UPHELD', 'REJECTED']) decision!: 'UPHELD' | 'REJECTED';
  @IsString() @MinLength(10) @MaxLength(2000) resolution!: string;
  @IsOptional() @IsString() @MaxLength(100) adjustmentRef?: string;
}
const ID = /^[A-Za-z0-9_-]{6,40}$/;

@ApiTags('portal-disputes')
@ApiBearerAuth()
@UserTypes('AFFILIATE', 'INFLUENCER')
@Controller({ path: 'portal/disputes', version: '1' })
export class PortalDisputesController {
  constructor(private readonly svc: DisputesService) {}

  @Post()
  @HttpCode(201)
  async raise(@Body() dto: RaiseDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.raise(u.id, dto, ci) };
  }

  @Get()
  async mine(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.mine(u.id) };
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  async withdraw(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.withdraw(u.id, id, ci) };
  }
}

@ApiTags('disputes-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/disputes', version: '1' })
export class AdminDisputesController {
  constructor(private readonly svc: DisputesService) {}

  @Get()
  @RequirePermissions('disputes:view')
  list(@Query() q: ListQuery) {
    return this.svc.list({ status: q.status, page: q.page ?? 1, pageSize: q.pageSize ?? 50 });
  }

  @Post(':id/review')
  @HttpCode(200)
  @RequirePermissions('disputes:decide')
  async review(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    if (!ID.test(id)) return { data: { ok: false } };
    return { data: await this.svc.startReview(id, u.id, ci) };
  }

  @Post(':id/decision')
  @HttpCode(200)
  @RequirePermissions('disputes:decide')
  async decide(
    @Param('id') id: string,
    @Body() dto: DecisionDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: await this.svc.decide(id, dto.decision, dto.resolution, dto.adjustmentRef, u.id, ci),
    };
  }
}
