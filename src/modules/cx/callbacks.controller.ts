import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { cxLimit } from './limits';
import { PiiService } from '../../common/crypto/pii.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  CALLBACK_LANGUAGES,
  CALLBACK_TOPICS,
  CallbacksService,
  CreateCallback,
} from './callbacks.service';

const PHONE = /^[+0-9][0-9 ()-]{7,17}$/;
const STATUSES = ['OPEN', 'QUEUED', 'SCHEDULED', 'ATTEMPTED', 'DONE', 'CANCELLED'] as const;

class CallbackBase {
  @IsOptional() @IsIn(CALLBACK_LANGUAGES) language?: string;
  @IsOptional() @Type(() => Date) @IsDate() windowStart?: Date;
  @IsOptional() @Type(() => Date) @IsDate() windowEnd?: Date;
  @IsIn(CALLBACK_TOPICS) topic!: string;
  @IsOptional() @IsString() @Matches(/^[a-z0-9-]{1,120}$/) productSlug?: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  /** Explicit consent to be called; must be true. Recorded as a versioned, purpose-specific consent artefact. */
  @IsBoolean() @Equals(true, { message: 'Consent to be called is required' }) consent!: boolean;
}
class PublicCallbackDto extends CallbackBase {
  @Matches(PHONE) phone!: string;
}
class CustomerCallbackDto extends CallbackBase {
  @IsOptional() @Matches(PHONE) phone?: string;
}
class StaffListQuery {
  @IsOptional() @IsIn(STATUSES) status?: (typeof STATUSES)[number];
  @IsOptional() @IsIn(['me', 'unassigned', 'any']) assigned?: 'me' | 'unassigned' | 'any';
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class AssignDto {
  @IsOptional() @IsUUID() userId?: string;
}
class AttemptDto {
  @IsIn(['NO_ANSWER', 'BUSY', 'SWITCHED_OFF', 'WRONG_NUMBER', 'CALL_BACK_LATER', 'SPOKE'])
  outcome!: string;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class DispositionDto {
  @IsIn(['DONE', 'CANCELLED', 'RESCHEDULE']) disposition!: 'DONE' | 'CANCELLED' | 'RESCHEDULE';
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @Type(() => Date) @IsDate() windowStart?: Date;
  @IsOptional() @Type(() => Date) @IsDate() windowEnd?: Date;
}

const toInput = (dto: CallbackBase, phone: string): CreateCallback => ({
  phone,
  language: dto.language,
  windowStart: dto.windowStart,
  windowEnd: dto.windowEnd,
  topic: dto.topic,
  productSlug: dto.productSlug,
  note: dto.note,
});

@ApiTags('callbacks')
@Controller({ path: 'callbacks', version: '1' })
export class PublicCallbacksController {
  constructor(private readonly svc: CallbacksService) {}

  /** Public: anyone may ask to be called back. Rate limited per IP and per number; consent is mandatory. */
  @Public()
  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(5), ttl: 60_000 } })
  async create(@Body() dto: PublicCallbackDto, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.create(toInput(dto, dto.phone), null, ci) };
  }
}

@ApiTags('me-callbacks')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/callbacks', version: '1' })
export class MeCallbacksController {
  constructor(
    private readonly svc: CallbacksService,
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
  ) {}

  private async customer(u: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { userId: u.id } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(5), ttl: 60_000 } })
  async create(
    @Body() dto: CustomerCallbackDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.customer(u);
    const phone = dto.phone ?? this.pii.decrypt(c.phoneEncrypted);
    return { data: await this.svc.create(toInput(dto, phone), c.id, ci) };
  }

  @Get()
  async mine(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.listMine((await this.customer(u)).id) };
  }

  @Delete(':id')
  async cancel(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    await this.svc.cancelMine((await this.customer(u)).id, id, ci, u.id);
    return { data: { ok: true } };
  }
}

@ApiTags('callbacks-admin')
@ApiBearerAuth()
@RequirePermissions('callbacks:work')
@Controller({ path: 'admin/callbacks', version: '1' })
export class CallbacksAdminController {
  constructor(private readonly svc: CallbacksService) {}

  @Get()
  async list(@Query() q: StaffListQuery, @CurrentUser() u: AuthUser) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.svc.staffList(u.id, {
      status: q.status,
      assigned: q.assigned,
      page,
      pageSize,
    });
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Get(':id')
  async detail(@Param('id') id: string) {
    return { data: await this.svc.staffDetail(id) };
  }

  /** Reveals the full number; every reveal is audited. */
  @Post(':id/reveal-phone')
  @HttpCode(200)
  async reveal(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.revealPhone(id, u.id, ci) };
  }

  @Post(':id/assign')
  @HttpCode(200)
  async assign(
    @Param('id') id: string,
    @Body() dto: AssignDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.assign(id, u.id, dto.userId, ci);
    return { data: { ok: true } };
  }

  @Post(':id/attempts')
  @HttpCode(201)
  async attempt(
    @Param('id') id: string,
    @Body() dto: AttemptDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.logAttempt(id, u.id, dto.outcome, dto.note, ci);
    return { data: { ok: true } };
  }

  @Post(':id/disposition')
  @HttpCode(200)
  async disposition(
    @Param('id') id: string,
    @Body() dto: DispositionDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.disposition(id, u.id, dto, ci);
    return { data: { ok: true } };
  }
}
