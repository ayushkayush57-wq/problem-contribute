import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { CurrentUser, UserTypes } from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { cxLimit } from '../cx/limits';
import { CLAIM_GUIDES } from './claim-guides';
import { LOAN_TYPES, LockerService } from './locker.service';
import {
  REMINDER_CHANNELS,
  REMINDER_KINDS,
  ReminderChannel,
  ReminderKindName,
} from './reminder.rules';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PAISE = /^\d{1,15}$/;
const POLICY_TYPES = [
  'HEALTH',
  'TERM_LIFE',
  'LIFE_SAVINGS',
  'MOTOR_CAR',
  'MOTOR_TWO_WHEELER',
  'TRAVEL',
  'HOME',
  'PERSONAL_ACCIDENT',
  'OTHER',
] as const;
const FREQ = ['SINGLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] as const;
const STATUS = ['ACTIVE', 'LAPSED', 'EXPIRED', 'CANCELLED'] as const;
const REF = /^[A-Za-z0-9][A-Za-z0-9 /-]{3,39}$/;

class PolicyBase {
  @IsString() @Length(2, 100) insurerName!: string;
  @IsIn(POLICY_TYPES) type!: (typeof POLICY_TYPES)[number];
  @IsString()
  @Matches(REF, { message: 'Policy number must be 4-40 letters, digits, spaces, - or /' })
  policyNumber!: string;
  @Matches(DAY) startDate!: string;
  @Matches(DAY) endDate!: string;
  @IsOptional() @Matches(PAISE) sumAssuredMinor?: string;
  @IsOptional() @Matches(PAISE) premiumMinor?: string;
  @IsOptional() @IsIn(FREQ) premiumFrequency?: (typeof FREQ)[number];
  @IsOptional() @Matches(DAY) nextPremiumDue?: string;
  @IsOptional() @IsIn(STATUS) status?: (typeof STATUS)[number];
}
class CreatePolicyDto extends PolicyBase {
  @IsOptional() @IsString() @MaxLength(60) applicationId?: string;
  @IsOptional() @IsString() @MaxLength(60) vaultDocumentId?: string;
}
class UpdatePolicyDto {
  @IsOptional() @IsString() @Length(2, 100) insurerName?: string;
  @IsOptional() @IsIn(POLICY_TYPES) type?: (typeof POLICY_TYPES)[number];
  @IsOptional() @IsString() @Matches(REF) policyNumber?: string;
  @IsOptional() @Matches(DAY) startDate?: string;
  @IsOptional() @Matches(DAY) endDate?: string;
  @IsOptional() @Matches(PAISE) sumAssuredMinor?: string;
  @IsOptional() @Matches(PAISE) premiumMinor?: string;
  @IsOptional() @IsIn(FREQ) premiumFrequency?: (typeof FREQ)[number];
  @IsOptional() @Matches(DAY) nextPremiumDue?: string;
  @IsOptional() @IsIn(STATUS) status?: (typeof STATUS)[number];
  @IsOptional() @IsString() @MaxLength(60) vaultDocumentId?: string;
}

class LoanBase {
  @IsString() @Length(2, 100) lenderName!: string;
  @IsIn(LOAN_TYPES) loanType!: string;
  @IsOptional()
  @IsString()
  @Matches(REF, { message: 'Account reference must be 4-40 letters, digits, spaces, - or /' })
  accountRef?: string;
  @IsOptional() @Matches(PAISE) principalMinor?: string;
  @IsOptional() @Matches(PAISE) outstandingMinor?: string;
  @Matches(/^[1-9]\d{0,14}$/, { message: 'EMI must be a positive amount in paise' })
  emiMinor!: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) interestRateBps?: number;
  @IsInt() @Min(1) @Max(31) emiDay!: number;
  @IsOptional() @Matches(DAY) tenureEndDate?: string;
  @IsOptional() @IsIn(STATUS) status?: (typeof STATUS)[number];
}
class UpdateLoanDto {
  @IsOptional() @IsString() @Length(2, 100) lenderName?: string;
  @IsOptional() @IsIn(LOAN_TYPES) loanType?: string;
  @IsOptional() @IsString() @Matches(REF) accountRef?: string;
  @IsOptional() @Matches(PAISE) principalMinor?: string;
  @IsOptional() @Matches(PAISE) outstandingMinor?: string;
  @IsOptional() @Matches(/^[1-9]\d{0,14}$/) emiMinor?: string;
  @IsOptional() @IsInt() @Min(0) @Max(10000) interestRateBps?: number;
  @IsOptional() @IsInt() @Min(1) @Max(31) emiDay?: number;
  @IsOptional() @Matches(DAY) tenureEndDate?: string;
  @IsOptional() @IsIn(STATUS) status?: (typeof STATUS)[number];
}

class RuleDto {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(60, { each: true })
  leadDays?: number[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @ArrayUnique()
  @IsIn(REMINDER_CHANNELS, { each: true })
  channels?: ReminderChannel[];
  @IsOptional() @IsBoolean() active?: boolean;
}
class MuteDto {
  @IsIn(['policy', 'loan', 'vault_document']) subjectType!: 'policy' | 'loan' | 'vault_document';
  @IsString() @MinLength(3) @MaxLength(60) subjectId!: string;
  @IsBoolean() muted!: boolean;
}

@ApiTags('locker')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me', version: '1' })
export class LockerController {
  constructor(private readonly svc: LockerService) {}

  private async cid(u: AuthUser): Promise<string> {
    return (await this.svc.customerOf(u.id)).id;
  }

  // ── policies ──
  @Get('policies')
  async policies(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.listPolicies(await this.cid(u)) };
  }

  /** Applications that reached POLICY_ISSUED on the platform and are not in the locker yet. */
  @Get('policies/suggestions')
  async suggestions(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.suggestions(await this.cid(u)) };
  }

  @Get('claim-guides')
  guides() {
    return { data: Object.values(CLAIM_GUIDES) };
  }

  @Post('policies')
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(30), ttl: 60_000 } })
  async createPolicy(@Body() dto: CreatePolicyDto, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.createPolicy(await this.cid(u), dto) };
  }

  @Get('policies/:id')
  async policy(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.getPolicy(await this.cid(u), id) };
  }

  @Patch('policies/:id')
  async updatePolicy(
    @Param('id') id: string,
    @Body() dto: UpdatePolicyDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.svc.updatePolicy(await this.cid(u), id, dto) };
  }

  @Delete('policies/:id')
  async deletePolicy(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await this.svc.deletePolicy(await this.cid(u), id);
    return { data: { ok: true } };
  }

  // ── loans ──
  @Get('loans')
  async loans(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.listLoans(await this.cid(u)) };
  }

  @Post('loans')
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(30), ttl: 60_000 } })
  async createLoan(@Body() dto: LoanBase, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.createLoan(await this.cid(u), dto) };
  }

  @Get('loans/:id')
  async loan(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.getLoan(await this.cid(u), id) };
  }

  @Patch('loans/:id')
  async updateLoan(
    @Param('id') id: string,
    @Body() dto: UpdateLoanDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.svc.updateLoan(await this.cid(u), id, dto) };
  }

  @Delete('loans/:id')
  async deleteLoan(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    await this.svc.deleteLoan(await this.cid(u), id);
    return { data: { ok: true } };
  }

  // ── reminders ──
  @Get('reminder-rules')
  async rules(@CurrentUser() u: AuthUser) {
    return {
      data: await this.svc.rules(await this.cid(u)),
      meta: {
        kinds: REMINDER_KINDS,
        channels: REMINDER_CHANNELS,
        note: 'WhatsApp and push need an explicit opt-in under Notifications. In-app inbox entries are always created.',
      },
    };
  }

  @Put('reminder-rules/:kind')
  async setRule(@Param('kind') kind: string, @Body() dto: RuleDto, @CurrentUser() u: AuthUser) {
    if (!REMINDER_KINDS.includes(kind as ReminderKindName)) throw new NotFoundException();
    return {
      data: await this.svc.setRule(await this.cid(u), kind as ReminderKindName, {
        leadDays: dto.leadDays,
        channels: dto.channels,
        active: dto.active,
      }),
    };
  }

  @Get('reminders')
  async reminders(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.upcoming(await this.cid(u)) };
  }

  @Post('reminders/mute')
  @HttpCode(200)
  async mute(@Body() dto: MuteDto, @CurrentUser() u: AuthUser) {
    return {
      data: await this.svc.setMute(await this.cid(u), dto.subjectType, dto.subjectId, dto.muted),
    };
  }

  @Post('reminders/:id/skip')
  @HttpCode(200)
  async skip(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.svc.cancelReminder(await this.cid(u), id);
    return { data: { ok: true } };
  }
}
