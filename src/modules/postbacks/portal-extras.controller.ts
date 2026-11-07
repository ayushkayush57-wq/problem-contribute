import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CurrentUser, UserTypes } from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { PostbackService } from './postbacks.service';

class PostbackDto {
  @IsString() @MaxLength(500) url!: string;
  @IsIn(['GET', 'POST']) method!: 'GET' | 'POST';
  @IsBoolean() enabled!: boolean;
  @IsOptional() @IsBoolean() rotateSecret?: boolean;
}
class PageQ {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class SeriesQ {
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
  @IsOptional() @IsUUID() campaignId?: string;
}

/** E13 extensions for the affiliate / influencer portal. Publisher identity always comes from the token. */
@ApiTags('portal-extras')
@ApiBearerAuth()
@UserTypes('AFFILIATE', 'INFLUENCER')
@Controller({ path: 'portal', version: '1' })
export class PortalExtrasController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postbacks: PostbackService,
  ) {}

  private async me(u: AuthUser) {
    const p = await this.prisma.publisher.findUnique({ where: { userId: u.id } });
    if (!p) throw new ForbiddenException();
    return p;
  }

  @Get('postback')
  async get(@CurrentUser() u: AuthUser) {
    const p = await this.me(u);
    return {
      data: {
        config: await this.postbacks.getConfig(p.id),
        macros: ['click_id', 'conv', 'type', 'status', 'ref', 'sub1', 'sub2', 'sub3', 'ts', 'sig'],
        signing:
          'sig = hex HMAC-SHA256(secret, params sorted by name and joined as k=v&k=v, excluding sig)',
      },
    };
  }

  @Put('postback')
  async put(@CurrentUser() u: AuthUser, @Body() dto: PostbackDto) {
    const p = await this.me(u);
    return { data: await this.postbacks.setConfig(p.id, u.id, dto) };
  }

  @Get('postback/deliveries')
  async deliveries(@CurrentUser() u: AuthUser, @Query() q: PageQ) {
    const p = await this.me(u);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.postbacks.deliveries(p.id, page, pageSize);
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Post('postback/deliveries/:id/retry')
  @HttpCode(200)
  async retry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const p = await this.me(u);
    await this.postbacks.retry(p.id, id);
    return { data: { ok: true } };
  }

  /** Daily clicks / attributed leads / valid conversions for the publisher, aggregated in SQL. */
  @Get('reports/timeseries')
  async series(@CurrentUser() u: AuthUser, @Query() q: SeriesQ) {
    const p = await this.me(u);
    const to = q.to ?? new Date();
    const from = q.from ?? new Date(to.getTime() - 30 * 86_400_000);
    if (from >= to || to.getTime() - from.getTime() > 366 * 86_400_000)
      throw new BadRequestException('Invalid range');
    const camp = q.campaignId ?? null;
    const [clicks, leads, convs] = await Promise.all([
      this.prisma.$queryRaw<{ d: Date; n: bigint }[]>`
        SELECT date_trunc('day', occurred_at) AS d, count(*) AS n FROM click_events
        WHERE publisher_id = ${p.id}::uuid AND klass = 'VALID' AND occurred_at >= ${from} AND occurred_at < ${to}
          AND (${camp}::uuid IS NULL OR campaign_id = ${camp}::uuid) GROUP BY 1`,
      this.prisma.$queryRaw<{ d: Date; n: bigint }[]>`
        SELECT date_trunc('day', attributed_at) AS d, count(*) AS n FROM attribution_records
        WHERE publisher_id = ${p.id}::uuid AND attributed_at >= ${from} AND attributed_at < ${to}
          AND (${camp}::uuid IS NULL OR campaign_id = ${camp}::uuid) GROUP BY 1`,
      this.prisma.$queryRaw<{ d: Date; n: bigint }[]>`
        SELECT date_trunc('day', created_at) AS d, count(*) AS n FROM conversion_events
        WHERE publisher_id = ${p.id}::uuid AND status = 'VALID' AND created_at >= ${from} AND created_at < ${to}
          AND (${camp}::uuid IS NULL OR campaign_id = ${camp}::uuid) GROUP BY 1`,
    ]);
    const days = new Map<
      string,
      { day: string; clicks: number; leads: number; conversions: number }
    >();
    const slot = (d: Date) => {
      const k = d.toISOString().slice(0, 10);
      const s = days.get(k) ?? { day: k, clicks: 0, leads: 0, conversions: 0 };
      days.set(k, s);
      return s;
    };
    for (const r of clicks) slot(r.d).clicks = Number(r.n);
    for (const r of leads) slot(r.d).leads = Number(r.n);
    for (const r of convs) slot(r.d).conversions = Number(r.n);
    return {
      data: {
        range: { from: from.toISOString(), to: to.toISOString(), timeZone: 'UTC' },
        points: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
      },
    };
  }

  /** Approved creatives of the campaigns the publisher is an approved participant in. */
  @Get('creatives')
  async creatives(@CurrentUser() u: AuthUser) {
    const p = await this.me(u);
    const rows = await this.prisma.campaignCreative.findMany({
      where: {
        approved: true,
        campaign: { participants: { some: { publisherId: p.id, status: 'APPROVED' } } },
      },
      include: { campaign: { select: { id: true, code: true, name: true } } },
      orderBy: { title: 'asc' },
      take: 500,
    });
    return {
      data: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        ref: r.ref,
        campaign: r.campaign,
      })),
    };
  }
}
