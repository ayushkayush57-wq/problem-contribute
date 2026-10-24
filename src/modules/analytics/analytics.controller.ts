import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import {
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AuditService } from '../audit/audit.service';
import { OpsService } from '../ops/ops.service';
import { REPORT_NAMES, ReportName, ReportsService } from './reports.service';

class ReportQuery {
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
  @IsOptional() @IsString() @MaxLength(20) groupBy?: string;
}
class BackfillDto {
  @Type(() => Date) @IsDate() from!: Date;
  @Type(() => Date) @IsDate() to!: Date;
}
class EventsQuery {
  @IsOptional() @IsString() @MaxLength(40) source?: string;
  @IsOptional() @IsIn(['APPLIED', 'STALE', 'IGNORED', 'REJECTED', 'DUPLICATE']) result?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@ApiTags('reports')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class AnalyticsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly ops: OpsService,
    private readonly jobs: JobsService,
    private readonly audit: AuditService,
  ) {}

  @Get('reports')
  @RequirePermissions('reports:view')
  list() {
    return { data: REPORT_NAMES };
  }

  /** Each report states its metric definitions, source, time zone and attribution rule in the response itself. */
  @Get('reports/:name')
  @RequirePermissions('reports:view')
  async report(@Param('name') name: string, @Query() q: ReportQuery) {
    if (!(REPORT_NAMES as readonly string[]).includes(name))
      throw new BadRequestException('Unknown report');
    return { data: await this.reports.run(name as ReportName, q) };
  }

  /** Recomputes daily summaries for a historical range in the background (large ranges never run inline). */
  @Post('reports/backfill')
  @HttpCode(202)
  @RequirePermissions('reports:view', 'system:view')
  @RequireStepUp()
  async backfill(@Body() dto: BackfillDto, @CurrentUser() u: AuthUser) {
    if (dto.to < dto.from || dto.to.getTime() - dto.from.getTime() > 400 * 86_400_000)
      throw new BadRequestException('Invalid or too large range (max 400 days)');
    await this.jobs.enqueue('analytics.backfill', {
      from: dto.from.toISOString(),
      to: dto.to.toISOString(),
    });
    await this.audit.record({
      actorId: u.id,
      action: 'analytics.backfill_requested',
      metadata: { from: dto.from.toISOString(), to: dto.to.toISOString() },
    });
    return { data: { queued: true } };
  }

  @Get('integrations/health')
  @RequirePermissions('integrations:view')
  async health() {
    return { data: await this.ops.integrationHealth() };
  }

  @Get('system/status')
  @RequirePermissions('system:view')
  async status() {
    return { data: await this.ops.systemStatus() };
  }

  @Get('webhook-events')
  @RequirePermissions('integrations:view')
  events(@Query() q: EventsQuery) {
    return this.ops.webhookEvents({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 50 });
  }
}
