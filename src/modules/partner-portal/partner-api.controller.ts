import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsDate, IsInt, IsOptional, Max, Min } from 'class-validator';
import type { Request } from 'express';
import { ClientCtx, ClientInfo, Public } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { PartnerWebhookService } from '../leads/partner-webhook.service';
import { AuthedKey, PartnerKeysService } from './partner-keys.service';
import { PartnerPortalService } from './partner-portal.service';
import { StatusDto } from './partner-portal.controller';

class UpdatedSinceQuery {
  @IsOptional() @Type(() => Date) @IsDate() updatedSince?: Date;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

/**
 * Machine API for partners (system-to-system). Public for the JWT guard because it authenticates with its own credential:
 * a hashed, scoped, revocable API key, optionally also a request signature (key scope `hmac:required`, signed with the
 * partner's webhook secret exactly like inbound webhooks). Responses never contain customer contact details.
 */
@ApiTags('partner-api')
@Controller({ path: 'partner/api/v1', version: '1' })
export class PartnerApiController {
  constructor(
    private readonly keys: PartnerKeysService,
    private readonly portal: PartnerPortalService,
    private readonly hooks: PartnerWebhookService,
    private readonly prisma: PrismaService,
  ) {}

  private async auth(
    authz: string | undefined,
    req: Request & { rawBody?: Buffer },
    signature: string | undefined,
    scope: 'leads:read' | 'leads:write',
  ): Promise<AuthedKey> {
    const k = await this.keys.authenticate(authz);
    this.keys.requireScope(k, scope);
    if (k.scopes.includes('hmac:required')) {
      // GET has no body: the signature then covers the empty string ("<t>.").
      await this.hooks.authenticate(k.partnerPublicId, signature, req.rawBody ?? Buffer.alloc(0));
    }
    return k;
  }

  @Public()
  @Post('leads/:ref/status')
  @HttpCode(200)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async status(
    @Headers('authorization') authz: string | undefined,
    @Headers('x-signature') signature: string | undefined,
    @Req() req: Request & { rawBody?: Buffer },
    @Param('ref') ref: string,
    @Body() dto: StatusDto,
    @ClientInfo() ci: ClientCtx,
  ) {
    const k = await this.auth(authz, req, signature, 'leads:write');
    const p = await this.prisma.partner.findUniqueOrThrow({ where: { id: k.partnerId } });
    const out = await this.portal.reportStatus(
      {
        userId: k.keyId,
        partnerId: k.partnerId,
        partnerPublicId: p.publicId,
        partnerName: p.displayName,
        role: 'OPS',
      },
      ref,
      dto,
      'API_KEY',
      k.keyId,
      ci,
    );
    return { data: out };
  }

  @Public()
  @Get('leads')
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async list(
    @Headers('authorization') authz: string | undefined,
    @Headers('x-signature') signature: string | undefined,
    @Req() req: Request & { rawBody?: Buffer },
    @Query() q: UpdatedSinceQuery,
  ) {
    const k = await this.auth(authz, req, signature, 'leads:read');
    if (q.updatedSince && Number.isNaN(q.updatedSince.getTime()))
      throw new BadRequestException('updatedSince must be an ISO date');
    const limit = q.limit ?? 100;
    const rows = await this.prisma.lead.findMany({
      where: {
        submissions: { some: { partnerId: k.partnerId } },
        ...(q.updatedSince ? { updatedAt: { gt: q.updatedSince } } : {}),
      },
      orderBy: { updatedAt: 'asc' },
      take: limit,
      select: {
        publicId: true,
        status: true,
        vertical: true,
        updatedAt: true,
        requestedAmountMinor: true,
        outcomeAmountMinor: true,
        submissions: {
          where: { partnerId: k.partnerId },
          select: { partnerRef: true, sentAt: true },
        },
      },
    });
    return {
      data: rows.map((r) => ({
        ref: r.publicId,
        status: r.status,
        vertical: r.vertical,
        partnerRef: r.submissions[0]?.partnerRef ?? null,
        submittedAt: r.submissions[0]?.sentAt ?? null,
        requestedAmountMinor: r.requestedAmountMinor,
        outcomeAmountMinor: r.outcomeAmountMinor,
        updatedAt: r.updatedAt,
      })),
      meta: { limit, nextUpdatedSince: rows.length ? rows[rows.length - 1]!.updatedAt : null },
    };
  }
}
