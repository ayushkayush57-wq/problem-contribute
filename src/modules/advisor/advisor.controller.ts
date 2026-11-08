import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDate,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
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
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { LeadsService } from '../leads/leads.service';
import { AdvisorService } from './advisor.service';

const OUTCOMES = [
  'CONNECTED_INTERESTED',
  'CONNECTED_NOT_INTERESTED',
  'CALL_BACK_LATER',
  'NO_ANSWER',
  'WRONG_NUMBER',
  'DOCS_PENDING',
  'CONVERTED',
  'DO_NOT_CONTACT',
] as const;

class QueueQuery {
  @IsOptional() @IsIn(['ALL', 'NEW_LEAD', 'CALLBACK', 'NEXT_ACTION']) kind?:
    'ALL' | 'NEW_LEAD' | 'CALLBACK' | 'NEXT_ACTION';
  @IsOptional() @IsIn(['mine', 'all']) scope?: 'mine' | 'all';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class CallDto {
  @IsIn(OUTCOMES) outcome!: (typeof OUTCOMES)[number];
  /** Free text. Never put OTPs, PAN, Aadhaar or card numbers here; matching patterns are removed server-side. */
  @IsOptional() @IsString() @MaxLength(2000) body?: string;
  @IsOptional() @IsString() @MaxLength(200) nextAction?: string;
  @IsOptional() @Type(() => Date) @IsDate() nextActionAt?: Date;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(14_400) durationSec?: number;
  @IsOptional() @IsString() @Matches(/^[a-z0-9_]{6,40}$/) callbackId?: string;
}
class ActionStatusDto {
  @IsIn(['DONE', 'CANCELLED']) status!: 'DONE' | 'CANCELLED';
}

/**
 * Advisor workbench. Phone numbers stay masked here; revealing one uses the existing audited endpoints
 * (`POST /admin/leads/:id/reveal-contact`, `POST /admin/callbacks/:id/reveal-phone`).
 */
@ApiTags('advisor')
@ApiBearerAuth()
@RequirePermissions('advisor:work')
@Controller({ path: 'admin/advisor', version: '1' })
export class AdvisorController {
  constructor(
    private readonly svc: AdvisorService,
    private readonly leads: LeadsService,
  ) {}

  @Get('queue')
  async queue(@Query() q: QueueQuery, @CurrentUser() u: AuthUser) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.svc.queue(await this.leads.actor(u.id), { ...q, page, pageSize });
    return {
      data: r.items,
      meta: { page, pageSize, total: r.total, counts: r.counts, capped: r.capped },
    };
  }

  @Get('leads/:leadId')
  async workspace(@Param('leadId', ParseUUIDPipe) leadId: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.workspace(await this.leads.actor(u.id), leadId) };
  }

  /** Call note + outcome + optional next action; applies the outcome's disposition in one step. */
  @Post('leads/:leadId/calls')
  @HttpCode(201)
  async call(
    @Param('leadId', ParseUUIDPipe) leadId: string,
    @Body() dto: CallDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.logCall(await this.leads.actor(u.id), leadId, dto, ci) };
  }

  @Post('next-actions/:id/status')
  @HttpCode(200)
  async nextAction(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ActionStatusDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.svc.setNextActionStatus(await this.leads.actor(u.id), id, dto.status);
    return { data: { ok: true } };
  }
}
