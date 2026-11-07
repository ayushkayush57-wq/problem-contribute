import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { ExperimentStatus } from '../../generated/prisma/client';
import { ConsentState, EventsService } from './events.service';
import { ExperimentsService } from './experiments.service';
import { EVENT_NAMES } from './taxonomy';

class EventItem {
  @IsIn(EVENT_NAMES as unknown as string[]) name!: string;
  @IsOptional() @IsObject() props?: Record<string, unknown>;
}
class EventsDto {
  /** Random per-browser id generated client-side, kept only when the visitor opted in. Stored as a keyed hash. */
  @IsOptional() @IsString() @Length(16, 64) @Matches(/^[A-Za-z0-9_-]+$/) anonId?: string;
  @IsIn(['ESSENTIAL', 'ANALYTICS', 'ALL']) consent!: ConsentState;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(25)
  @ValidateNested({ each: true })
  @Type(() => EventItem)
  events!: EventItem[];
}
class AssignQuery {
  @IsString() @Length(16, 64) @Matches(/^[A-Za-z0-9_-]+$/) anonId!: string;
  @IsOptional() @IsIn(['ESSENTIAL', 'ANALYTICS', 'ALL']) consent?: ConsentState;
}
class RangeQuery {
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
  @IsOptional() @IsString() @Matches(/^[a-z0-9_-]{1,40}$/i) source?: string;
  @IsOptional() @IsString() @Matches(/^[a-z0-9_-]{1,40}$/i) category?: string;
}
class VariantDto {
  @IsString() @Length(1, 30) key!: string;
  @IsInt() @Min(0) @Max(10_000) weightBps!: number;
}
class CreateExperimentDto {
  @IsString() @Length(3, 40) key!: string;
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsArray() @ValidateNested({ each: true }) @Type(() => VariantDto) variants!: VariantDto[];
}
class UpdateExperimentDto {
  @IsOptional() @IsString() @Length(1, 120) name?: string;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VariantDto)
  variants?: VariantDto[];
}
class StatusDto {
  @IsEnum(ExperimentStatus) status!: ExperimentStatus;
}
class ResultsQuery {
  @IsOptional() @IsIn(EVENT_NAMES as unknown as string[]) goal?: string;
}

function range(q: RangeQuery): { from: Date; to: Date } {
  const to = q.to ?? new Date();
  const from = q.from ?? new Date(to.getTime() - 30 * 86_400_000);
  if (from >= to) throw new BadRequestException('from must be before to');
  if (to.getTime() - from.getTime() > 366 * 86_400_000)
    throw new BadRequestException('Range too large');
  return { from, to };
}

/** Public, consent-aware intake. No cookies are set and no PII is accepted. */
@ApiTags('analytics-events')
@Controller({ version: '1' })
export class EventsController {
  constructor(
    private readonly events: EventsService,
    private readonly experiments: ExperimentsService,
  ) {}

  @Public()
  @Post('events')
  @HttpCode(202)
  @Throttle({
    default: { limit: () => Number(process.env.THROTTLE_EVENTS_PER_MINUTE ?? 60), ttl: 60_000 },
  })
  async ingest(@Body() dto: EventsDto, @Headers('dnt') dnt: string | undefined) {
    return { data: await this.events.ingest(dto, dnt === '1') };
  }

  /** Deterministic: same anonymous id + experiment => same variant, every time, on every device that shares the id. */
  @Public()
  @Get('experiments/:key/assignment')
  @Throttle({
    default: { limit: () => Number(process.env.THROTTLE_ASSIGN_PER_MINUTE ?? 120), ttl: 60_000 },
  })
  async assignment(
    @Param('key') key: string,
    @Query() q: AssignQuery,
    @Headers('dnt') dnt: string | undefined,
  ) {
    const persist = dnt !== '1' && (q.consent === 'ANALYTICS' || q.consent === 'ALL');
    return { data: await this.experiments.assign(key, q.anonId, persist) };
  }
}

@ApiTags('analytics-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class ProductAnalyticsAdminController {
  constructor(
    private readonly events: EventsService,
    private readonly experiments: ExperimentsService,
  ) {}

  @Get('analytics/funnel')
  @RequirePermissions('reports:view')
  async funnel(@Query() q: RangeQuery) {
    return {
      data: await this.events.funnel({ ...range(q), source: q.source, category: q.category }),
    };
  }

  @Get('analytics/top')
  @RequirePermissions('reports:view')
  async top(@Query() q: RangeQuery) {
    return { data: await this.events.top(range(q)) };
  }

  @Get('analytics/lead-quality')
  @RequirePermissions('reports:view')
  async quality(@Query() q: RangeQuery) {
    return { data: await this.events.leadQuality(range(q)) };
  }

  @Get('experiments')
  @RequirePermissions('experiments:manage')
  async list() {
    return { data: await this.experiments.list() };
  }

  @Post('experiments')
  @RequirePermissions('experiments:manage')
  async create(
    @Body() dto: CreateExperimentDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.experiments.create(dto, u.id, ci) };
  }

  @Get('experiments/:key')
  @RequirePermissions('experiments:manage')
  async get(@Param('key') key: string) {
    return { data: await this.experiments.get(key) };
  }

  @Put('experiments/:key')
  @RequirePermissions('experiments:manage')
  async update(
    @Param('key') key: string,
    @Body() dto: UpdateExperimentDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.experiments.update(key, dto, u.id, ci) };
  }

  @Post('experiments/:key/status')
  @HttpCode(200)
  @RequirePermissions('experiments:manage')
  async status(
    @Param('key') key: string,
    @Body() dto: StatusDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.experiments.setStatus(key, dto.status, u.id, ci) };
  }

  @Get('experiments/:key/results')
  @RequirePermissions('experiments:manage')
  async results(@Param('key') key: string, @Query() q: ResultsQuery) {
    return { data: await this.experiments.results(key, q.goal ?? 'application_submit') };
  }
}
