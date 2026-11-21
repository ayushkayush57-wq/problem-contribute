import { Body, Controller, Get, Header, HttpCode, Param, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { Response } from 'express';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { ApplyService } from './apply.service';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const limit = () => Number(process.env.THROTTLE_APPLY_PER_MINUTE ?? 30);

class ConfigQuery {
  @Matches(SLUG) product!: string;
  @IsOptional() @IsString() @MaxLength(64) deviceId?: string;
}
class GateDto {
  @IsString() @MinLength(2) @MaxLength(100) name!: string;
  @IsEmail() @MaxLength(254) email!: string;
}
class IntentDto {
  @Matches(SLUG) productSlug!: string;
  @IsOptional() @IsString() @MaxLength(64) deviceId?: string;
  @IsOptional() @IsString() @MaxLength(64) clickRef?: string;
  @IsOptional() @ValidateNested() @Type(() => GateDto) gate?: GateDto;
  /** The consent version the visitor was shown; refused if it is not the current one. */
  @IsOptional() @Type(() => Number) @IsInt() consentVersion?: number;
}
class MeIntentDto {
  @Matches(SLUG) productSlug!: string;
  @IsOptional() @IsString() @MaxLength(64) clickRef?: string;
}
class WithdrawDto {
  @IsEmail() @MaxLength(254) email!: string;
}

@ApiTags('apply')
@Controller({ path: 'apply', version: '1' })
export class ApplyController {
  constructor(private readonly svc: ApplyService) {}

  /** Is a hand-off possible for this product, and does this device still need to give name and email. */
  @Public()
  @Get('config')
  @Throttle({ default: { limit, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  async config(@Query() q: ConfigQuery) {
    return { data: await this.svc.config(q.product, q.deviceId) };
  }

  /** Guest hand-off: registers the identity (gate form, once per device) and returns the /go token. */
  @Public()
  @Post('intent')
  @HttpCode(201)
  @Throttle({ default: { limit, ttl: 60_000 } })
  async intent(@Body() dto: IntentDto, @ClientInfo() ci: ClientCtx) {
    return {
      data: await this.svc.createIntent(
        {
          slug: dto.productSlug,
          deviceId: dto.deviceId,
          clickRef: dto.clickRef,
          gate: dto.gate,
          consentVersion: dto.consentVersion,
        },
        null,
        ci,
      ),
    };
  }

  /** Withdraw the consent given at the gate. Erases name and email; the consent record itself is kept as proof. */
  @Public()
  @Post('withdraw')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async withdraw(@Body() dto: WithdrawDto, @ClientInfo() ci: ClientCtx) {
    // Uniform answer: whether or not the address was known is not revealed.
    await this.svc.withdraw(dto.email, ci);
    return {
      data: {
        ok: true,
        message: 'If that address had given consent, it has been withdrawn and the details erased.',
      },
    };
  }
}

/** Signed-in customers: never asked for anything. Their account is the identity. */
@ApiTags('apply')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/apply', version: '1' })
export class MeApplyController {
  constructor(
    private readonly svc: ApplyService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('intent')
  @HttpCode(201)
  async intent(@Body() dto: MeIntentDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const c = await this.prisma.customer.findUnique({
      where: { userId: u.id },
      select: { id: true, anonymizedAt: true },
    });
    return {
      data: await this.svc.createIntent(
        { slug: dto.productSlug, clickRef: dto.clickRef },
        c && !c.anonymizedAt ? c.id : null,
        ci,
      ),
    };
  }
}

/**
 * The hand-off itself. A plain browser navigation: bearer tokens are not sent on one, so identity comes from the
 * server-side intent row. The destination is read from the product row, never from the query string, so this is
 * not an open redirect. A tracking failure never stops the redirect.
 */
@ApiTags('apply')
@Controller({ path: 'go', version: '1' })
export class GoController {
  constructor(private readonly svc: ApplyService) {}

  /** Declared first so "direct" is not read as a token. */
  @Public()
  @Get('direct/:slug')
  @Throttle({
    default: { limit: () => Number(process.env.THROTTLE_REDIRECT_PER_MINUTE ?? 600), ttl: 60_000 },
  })
  @Header('Cache-Control', 'no-store')
  async direct(@Param('slug') slug: string, @ClientInfo() ci: ClientCtx, @Res() res: Response) {
    const base = process.env.PUBLIC_BASE_URL ?? '/';
    let to = base;
    try {
      const r = await this.svc.direct(SLUG.test(slug) ? slug : '', ci);
      to = r.destination ?? r.fallback;
    } catch {
      // never block the visitor on our own failure
    }
    res.redirect(302, to);
  }

  @Public()
  @Get(':token')
  @Throttle({
    default: { limit: () => Number(process.env.THROTTLE_REDIRECT_PER_MINUTE ?? 600), ttl: 60_000 },
  })
  @Header('Cache-Control', 'no-store')
  async go(@Param('token') token: string, @ClientInfo() ci: ClientCtx, @Res() res: Response) {
    const base = process.env.PUBLIC_BASE_URL ?? '/';
    let to = base;
    try {
      if (/^[A-Za-z0-9_-]{20,80}$/.test(token)) {
        const r = await this.svc.recordClick(token, ci);
        to = r.destination ?? r.fallback;
      }
    } catch {
      // never block the visitor on our own failure: the site is the fallback
    }
    res.redirect(302, to);
  }
}
