import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { FraudService } from './fraud.service';

const KINDS = [
  'DUPLICATE_PHONE',
  'DUPLICATE_EMAIL',
  'DUPLICATE_DEVICE',
  'IP_VELOCITY',
  'PHONE_VELOCITY',
  'DISPOSABLE_EMAIL',
  'NAME_MISMATCH',
  'BOT_SUSPECTED',
  'OTHER',
] as const;

class Paging {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class SignalsQuery extends Paging {
  @IsOptional() @IsIn(['NEW', 'CONFIRMED_FRAUD', 'FALSE_POSITIVE']) status?:
    'NEW' | 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE';
  @IsOptional() @IsIn(KINDS) kind?: (typeof KINDS)[number];
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) minScore?: number;
}
class GroupsQuery extends Paging {
  @IsOptional() @IsIn(['OPEN', 'CONFIRMED', 'DISMISSED']) status?:
    'OPEN' | 'CONFIRMED' | 'DISMISSED';
}
class ReviewDto {
  @IsIn(['CONFIRMED_FRAUD', 'FALSE_POSITIVE']) decision!: 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE';
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class ResolveDto {
  @IsIn(['CONFIRMED', 'DISMISSED']) status!: 'CONFIRMED' | 'DISMISSED';
  @IsOptional() @IsUUID() primaryLeadId?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/** Risk review. Signals are advice for a human: nothing here rejects a lead or customer. */
@ApiTags('fraud-admin')
@ApiBearerAuth()
@RequirePermissions('fraud:review')
@Controller({ path: 'admin/fraud', version: '1' })
export class FraudController {
  constructor(private readonly svc: FraudService) {}

  @Get('summary')
  async summary() {
    return { data: await this.svc.summary() };
  }

  @Get('signals')
  async signals(@Query() q: SignalsQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.svc.listSignals({ ...q, page, pageSize });
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Get('leads/:leadId')
  async lead(@Param('leadId', ParseUUIDPipe) leadId: string) {
    return { data: await this.svc.leadRisk(leadId) };
  }

  @Post('signals/:id/review')
  @HttpCode(200)
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.review(id, u.id, dto.decision, dto.note, ci);
    return { data: { ok: true } };
  }

  @Get('groups')
  async groups(@Query() q: GroupsQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.svc.listGroups({ status: q.status, page, pageSize });
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Get('groups/:id')
  async group(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.svc.groupDetail(id) };
  }

  @Post('groups/:id/resolve')
  @HttpCode(200)
  async resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.resolveGroup(id, u.id, dto, ci);
    return { data: { ok: true } };
  }
}
