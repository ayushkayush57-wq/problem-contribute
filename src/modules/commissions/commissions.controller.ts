import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { CommissionStatus, ConversionType } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { CommissionsService } from './commissions.service';
import { FinanceReportsService } from './finance-reports.service';
import { LedgerService } from './ledger.service';

class TierDto {
  @IsInt() @Min(1) minCount!: number;
  @IsOptional() @IsInt() @Min(0) fixedMinor?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) percentBps?: number;
}
class RuleDto {
  @IsString() @Length(3, 120) name!: string;
  @IsEnum(ConversionType) trigger!: ConversionType;
  @IsIn(['FIXED', 'PERCENT', 'HYBRID', 'TIERED']) model!: 'FIXED' | 'PERCENT' | 'HYBRID' | 'TIERED';
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsUUID() campaignId?: string;
  @IsOptional() @IsUUID() publisherId?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000_000) fixedMinor?: number;
  @IsOptional() @IsInt() @Min(0) @Max(10000) percentBps?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TierDto)
  tiers?: TierDto[];
  @IsOptional() @IsInt() @Min(0) maxPerConversionMinor?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10000) priority?: number;
  @IsString() effectiveFrom!: string;
  @IsOptional() @IsString() effectiveTo?: string;
}
class EndRuleDto {
  @Type(() => Date) @IsDate() at!: Date;
}
class ReasonDto {
  @IsString() @Length(5, 300) reason!: string;
}
class AdjustDto {
  @IsUUID() publisherId!: string;
  @IsInt() @Min(-100_000_000_000) @Max(100_000_000_000) amountMinor!: number;
  @IsIn(['PENDING', 'PAYABLE']) bucket!: 'PENDING' | 'PAYABLE';
  @IsString() @Length(5, 300) reason!: string;
}
class ListQuery {
  @IsOptional() @IsUUID() publisherId?: string;
  @IsOptional() @IsUUID() campaignId?: string;
  @IsOptional() @IsEnum(CommissionStatus) status?: CommissionStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@ApiTags('commissions-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class CommissionsAdminController {
  constructor(
    private readonly commissions: CommissionsService,
    private readonly ledger: LedgerService,
    private readonly reports: FinanceReportsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('commission-rules')
  @RequirePermissions('commissions:view')
  async rules() {
    return {
      data: await this.prisma.commissionRule.findMany({
        orderBy: [{ trigger: 'asc' }, { effectiveFrom: 'desc' }],
      }),
    };
  }

  /** Creates an approval request; the rule only exists once a different person with the right permission approves. */
  @Post('commission-rules')
  @RequirePermissions('commissions:manage_rules')
  @RequireStepUp()
  async proposeRule(@Body() dto: RuleDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const r = await this.commissions.requestRule(dto, u.id, ci);
    return { data: { approvalId: r.id, status: 'PENDING_APPROVAL' } };
  }

  @Post('commission-rules/:id/end')
  @HttpCode(200)
  @RequirePermissions('commissions:manage_rules')
  @RequireStepUp()
  async end(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EndRuleDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.commissions.endRule(id, dto.at, u.id);
    return { data: { ok: true } };
  }

  @Get('commissions')
  @RequirePermissions('commissions:view')
  async list(@Query() q: ListQuery) {
    return this.commissions.list({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 25 });
  }

  @Get('commissions/:id')
  @RequirePermissions('commissions:view')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    const c = await this.prisma.commission.findUnique({ where: { id }, include: { rule: true } });
    if (!c) throw new NotFoundException();
    return {
      data: {
        ...c,
        ledger: (
          await this.prisma.commissionLedger.findMany({
            where: { commissionId: id },
            orderBy: { id: 'asc' },
          })
        ).map((l) => ({
          ...l,
          id: l.id.toString(),
          reversesEntryId: l.reversesEntryId?.toString() ?? null,
        })),
      },
    };
  }

  @Post('commissions/:id/validate')
  @HttpCode(200)
  @RequirePermissions('commissions:validate')
  async validate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.commissions.confirm(id, u.id) };
  }
  @Post('commissions/:id/reject')
  @HttpCode(200)
  @RequirePermissions('commissions:validate')
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
  ) {
    await this.commissions.reject(id, dto.reason, u.id);
    return { data: { ok: true } };
  }
  @Post('commissions/:id/recalculate')
  @HttpCode(200)
  @RequirePermissions('commissions:validate')
  async recalc(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.commissions.recalculate(id, u.id) };
  }

  /** Corrections are new, approved ledger entries. Nothing already posted is ever edited. */
  @Post('commission-adjustments')
  @RequirePermissions('commissions:adjust')
  @RequireStepUp()
  async adjust(@Body() dto: AdjustDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const r = await this.commissions.requestAdjustment(dto, u.id, ci);
    return { data: { approvalId: r.id, status: 'PENDING_APPROVAL' } };
  }

  @Get('publishers/:id/ledger')
  @RequirePermissions('commissions:view')
  async publisherLedger(@Param('id', ParseUUIDPipe) id: string) {
    return {
      data: {
        balances: await this.ledger.balances(id),
        entries: await this.ledger.entries(id, 200),
      },
    };
  }

  @Get('finance/liability')
  @RequirePermissions('finance:reports')
  async liability() {
    return { data: await this.reports.liability() };
  }
  @Get('finance/reconciliation')
  @RequirePermissions('finance:reports')
  async reconcile() {
    return { data: await this.reports.reconcile() };
  }
}

@ApiTags('portal-commissions')
@ApiBearerAuth()
@UserTypes('AFFILIATE', 'INFLUENCER')
@Controller({ path: 'portal', version: '1' })
export class PortalCommissionsController {
  constructor(
    private readonly commissions: CommissionsService,
    private readonly ledger: LedgerService,
    private readonly prisma: PrismaService,
  ) {}

  private async pubId(u: AuthUser) {
    return (await this.prisma.publisher.findUniqueOrThrow({ where: { userId: u.id } })).id;
  }

  @Get('commissions')
  async mine(@Query() q: ListQuery, @CurrentUser() u: AuthUser) {
    const r = await this.commissions.list({
      publisherId: await this.pubId(u),
      status: q.status,
      campaignId: q.campaignId,
      page: q.page ?? 1,
      pageSize: q.pageSize ?? 25,
    });
    // publisher view: no rule internals, only what they need to understand the amount
    return {
      data: r.data.map((c) => ({
        id: c.id,
        campaignId: c.campaignId,
        amountMinor: c.amountMinor,
        currency: c.currency,
        status: c.status,
        statusReason: ['REJECTED', 'REVERSED'].includes(c.status) ? c.statusReason : null,
        holdUntil: c.holdUntil,
        createdAt: c.createdAt,
      })),
      meta: r.meta,
    };
  }

  @Get('balance')
  async balance(@CurrentUser() u: AuthUser) {
    const id = await this.pubId(u);
    const b = await this.ledger.balances(id);
    return {
      data: {
        currency: 'INR',
        confirmedHeldMinor: b.pendingMinor,
        payableMinor: b.payableMinor,
        note: 'Held amounts become payable after the hold period. Payable excludes amounts already requested for payout.',
      },
    };
  }
}
