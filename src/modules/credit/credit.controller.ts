import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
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
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { NoStoreInterceptor } from '../../common/utils/no-store.interceptor';
import { CreditService } from './credit.service';
import { SimAction } from './credit.model';

/** The pull is expensive and (when live) billed: far tighter than the default limit. */
const pullPerMinute = (): number => Number(process.env.THROTTLE_CREDIT_PULL_PER_MINUTE ?? 5);

class ConsentDto {
  @IsBoolean() granted!: boolean;
  @IsInt() @Min(1) version!: number;
}
class PullDto {
  @Matches(/^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/, { message: 'pan must look like ABCDE1234F' })
  pan!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dob must be YYYY-MM-DD' }) dob!: string;
  @IsOptional() @IsString() @Length(2, 100) name?: string;
}
enum SimActionType {
  PAY_DOWN_UTILISATION = 'PAY_DOWN_UTILISATION',
  CLEAR_DUES = 'CLEAR_DUES',
  NEW_ENQUIRY = 'NEW_ENQUIRY',
  CLOSE_ACCOUNT = 'CLOSE_ACCOUNT',
}
class SimActionDto {
  @IsEnum(SimActionType) type!: SimActionType;
  @IsOptional() @IsInt() @Min(0) @Max(100) targetPct?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10) count?: number;
  @IsOptional() @IsString() @Length(1, 40) accountId?: string;
}
class SimulateDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => SimActionDto)
  actions!: SimActionDto[];
}
class ReminderDto {
  @IsInt() @Min(1) @Max(90) inDays!: number;
}
class AdminListQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

function toAction(a: SimActionDto): SimAction {
  switch (a.type) {
    case 'PAY_DOWN_UTILISATION':
      if (a.targetPct === undefined) throw new BadRequestException('targetPct is required');
      return { type: a.type, targetPct: a.targetPct };
    case 'CLEAR_DUES':
      return { type: a.type };
    case 'NEW_ENQUIRY':
      return { type: a.type, count: a.count ?? 1 };
    case 'CLOSE_ACCOUNT':
      if (!a.accountId) throw new BadRequestException('accountId is required');
      return { type: a.type, accountId: a.accountId };
    default:
      throw new BadRequestException('Unknown action');
  }
}

@ApiTags('credit')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/credit', version: '1' })
@UseInterceptors(NoStoreInterceptor)
export class CreditController {
  constructor(private readonly credit: CreditService) {}

  @Get('consent')
  async consentState(@CurrentUser() u: AuthUser) {
    return { data: await this.credit.consentState(u.id) };
  }

  /** Explicit grant (or decline) against the current text version. Nothing is pulled until the customer asks. */
  @Post('consent')
  @HttpCode(200)
  async consent(@Body() dto: ConsentDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.credit.setConsent(u.id, dto.granted, dto.version, ci) };
  }

  @Delete('consent')
  async withdraw(@CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.credit.withdraw(u.id, ci) };
  }

  /** Soft pull only. Once per interval (setting) unless staff policy allows forcing. */
  @Post('report')
  @HttpCode(201)
  @Throttle({ default: { limit: pullPerMinute, ttl: 60_000 } })
  async pull(@Body() dto: PullDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.credit.pull(u.id, dto, ci) };
  }

  @Get('report')
  async report(@CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.credit.getReport(u.id, ci) };
  }

  @Get('history')
  async history(@CurrentUser() u: AuthUser) {
    return { data: await this.credit.history(u.id) };
  }

  @Post('simulate')
  @HttpCode(200)
  async simulate(@Body() dto: SimulateDto, @CurrentUser() u: AuthUser) {
    return { data: await this.credit.simulate(u.id, dto.actions.map(toAction)) };
  }

  @Get('plan')
  async plan(@CurrentUser() u: AuthUser) {
    return { data: await this.credit.plan(u.id) };
  }

  @Post('plan/:actionId/reminder')
  @HttpCode(201)
  async reminder(
    @Param('actionId') actionId: string,
    @Body() dto: ReminderDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.credit.scheduleReminder(u.id, actionId, dto.inDays) };
  }

  @Get('alerts')
  async alerts(@CurrentUser() u: AuthUser) {
    return { data: await this.credit.alerts(u.id) };
  }

  @Post('alerts/:id/read')
  @HttpCode(200)
  async readAlert(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.credit.markAlertRead(u.id, id) };
  }
}

@ApiTags('credit')
@Controller({ path: 'credit', version: '1' })
export class CreditGuideController {
  constructor(private readonly credit: CreditService) {}

  /** Static educational content (factor weights, bands, soft-pull explainer, dispute guide). No personal data. */
  @Public()
  @Get('guide')
  @Header('Cache-Control', 'public, max-age=3600')
  guide() {
    return { data: this.credit.guide() };
  }
}

@ApiTags('credit-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/credit', version: '1' })
export class CreditAdminController {
  constructor(private readonly credit: CreditService) {}

  /** Report metadata only: band, bureau, dates. No PAN, no tradelines. */
  @Get('reports')
  @RequirePermissions('credit:view_reports')
  async list(@Query() q: AdminListQuery) {
    return this.credit.adminList(q.page ?? 1, q.pageSize ?? 25);
  }

  /** Masked summary for one customer. Every read is audited. */
  @Get('customers/:customerId')
  @RequirePermissions('credit:view_reports')
  async summary(
    @Param('customerId') customerId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.credit.adminSummary(customerId, u.id, ci) };
  }
}
