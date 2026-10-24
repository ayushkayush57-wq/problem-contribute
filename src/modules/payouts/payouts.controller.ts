import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Request } from 'express';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
  RequireStepUp,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PayoutStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { PayoutsService } from './payouts.service';

class ProfileDto {
  @IsIn(['BANK', 'UPI']) method!: 'BANK' | 'UPI';
  @IsString() @Length(2, 100) beneficiaryName!: string;
  @IsOptional() @IsString() @MaxLength(30) account?: string;
  @IsOptional() @IsString() @MaxLength(15) ifsc?: string;
  @IsOptional() @IsString() @MaxLength(100) upi?: string;
  @IsOptional() @Matches(/^[A-Z0-9]{4}$/) panLast4?: string;
  @IsString() @Length(1, 200) password!: string;
}
class ListQuery {
  @IsOptional() @IsEnum(PayoutStatus) status?: PayoutStatus;
  @IsOptional() @IsUUID() publisherId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class NoteDto {
  @IsString() @Length(5, 300) note!: string;
}
class ApproveDto {
  @IsOptional() @IsString() @MaxLength(100) invoiceRef?: string;
}
class BatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  payoutIds!: string[];
}
class VerifyDto {
  @IsIn(['VERIFIED', 'REJECTED']) verdict!: 'VERIFIED' | 'REJECTED';
}

@ApiTags('portal-payouts')
@ApiBearerAuth()
@UserTypes('AFFILIATE', 'INFLUENCER')
@Controller({ path: 'portal', version: '1' })
export class PortalPayoutsController {
  constructor(
    private readonly payouts: PayoutsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('payout-profile')
  async profile(@CurrentUser() u: AuthUser) {
    return { data: await this.payouts.getProfile(u.id) };
  }

  /** Changing beneficiary details needs the password again and resets verification. */
  @Post('payout-profile')
  @Throttle({
    default: {
      limit: () => Number(process.env.THROTTLE_PAYOUT_PROFILE_PER_MINUTE ?? 5),
      ttl: 60_000,
    },
  })
  async setProfile(
    @Body() dto: ProfileDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.payouts.upsertProfile(u.id, dto, ci) };
  }

  @Post('payouts')
  async request(@CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const r = await this.payouts.request(u.id, ci);
    return { data: { id: r.publicId, amountMinor: r.amountMinor, status: r.status } };
  }

  @Get('payouts')
  async mine(@CurrentUser() u: AuthUser) {
    const pub = await this.prisma.publisher.findUniqueOrThrow({ where: { userId: u.id } });
    const rows = await this.prisma.payoutRequest.findMany({
      where: { publisherId: pub.id },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { transactions: { select: { status: true, settledAt: true, utr: true } } },
    });
    return {
      data: rows.map((r) => ({
        id: r.publicId,
        amountMinor: r.amountMinor,
        currency: r.currency,
        status: r.status,
        invoiceRef: r.invoiceRef,
        createdAt: r.createdAt,
        settledAt: r.transactions.find((t) => t.status === 'PAID')?.settledAt ?? null,
        utr: r.transactions.find((t) => t.status === 'PAID')?.utr ?? null,
      })),
    };
  }

  @Post('payouts/:id/cancel')
  @HttpCode(200)
  async cancel(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    await this.payouts.cancel(u.id, id, ci);
    return { data: { ok: true } };
  }
}

@ApiTags('payouts-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class PayoutsAdminController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('payouts')
  @RequirePermissions('payouts:view')
  list(@Query() q: ListQuery) {
    return this.payouts.list({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 25 });
  }

  @Post('payouts/:id/review')
  @HttpCode(200)
  @RequirePermissions('payouts:review')
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.payouts.startReview(id, u.id, ci);
    return { data: { ok: true } };
  }

  @Post('payouts/:id/approve')
  @HttpCode(200)
  @RequirePermissions('payouts:approve')
  @RequireStepUp()
  async approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.payouts.approve(id, dto.invoiceRef, u.id, ci);
    return { data: { ok: true } };
  }

  @Post('payouts/:id/reject')
  @HttpCode(200)
  @RequirePermissions('payouts:review')
  @RequireStepUp()
  async reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.payouts.reject(id, dto.note, u.id, ci);
    return { data: { ok: true } };
  }

  @Post('payout-batches')
  @RequirePermissions('payouts:execute')
  @RequireStepUp()
  async batch(@Body() dto: BatchDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.payouts.executeBatch(dto.payoutIds, u.id, ci) };
  }

  @Post('payouts/:id/retry-dispatch')
  @HttpCode(200)
  @RequirePermissions('payouts:execute')
  @RequireStepUp()
  async retry(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.payouts.retryDispatch(id, u.id) };
  }

  /**
   * Least privilege: payouts:verify_profile (not payouts:view). Only the people who must decide on a
   * beneficiary see its name; reviewers/approvers of payouts do not. Non-secret fields only; read is audited.
   */
  @Get('payout-profiles/:publisherId')
  @RequirePermissions('payouts:verify_profile')
  async profile(
    @Param('publisherId', ParseUUIDPipe) publisherId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.payouts.adminProfileView(publisherId, u.id, ci) };
  }

  @Post('payout-profiles/:publisherId/verify')
  @HttpCode(200)
  @RequirePermissions('payouts:verify_profile')
  @RequireStepUp()
  async verify(
    @Param('publisherId', ParseUUIDPipe) publisherId: string,
    @Body() dto: VerifyDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.payouts.verifyProfile(publisherId, dto.verdict, u.id, ci);
    return { data: { ok: true } };
  }
}

@ApiTags('webhooks')
@Controller({ path: 'webhooks/payments', version: '1' })
export class PaymentsWebhookController {
  constructor(private readonly payouts: PayoutsService) {}

  /** Money state changes only on a verified provider callback; unsigned or stale ones are refused. */
  @Public()
  @Post(':provider')
  @HttpCode(202)
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  async event(
    @Param('provider') provider: string,
    @Headers('x-signature') sig: string | undefined,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    if (!req.rawBody || !this.payouts.verifySignature(sig, req.rawBody))
      throw new UnauthorizedException();
    const b = req.body as {
      eventId?: unknown;
      providerRef?: unknown;
      status?: unknown;
      amountMinor?: unknown;
      utr?: unknown;
      reason?: unknown;
    };
    if (
      typeof b.eventId !== 'string' ||
      typeof b.providerRef !== 'string' ||
      (b.status !== 'PAID' && b.status !== 'FAILED')
    )
      throw new UnauthorizedException();
    return {
      data: await this.payouts.handleProviderEvent(provider.slice(0, 40), {
        eventId: b.eventId.slice(0, 100),
        providerRef: b.providerRef.slice(0, 100),
        status: b.status,
        amountMinor: Number.isSafeInteger(b.amountMinor) ? (b.amountMinor as number) : undefined,
        utr: typeof b.utr === 'string' ? b.utr.slice(0, 60) : undefined,
        reason: typeof b.reason === 'string' ? b.reason.slice(0, 200) : undefined,
      }),
    };
  }
}
