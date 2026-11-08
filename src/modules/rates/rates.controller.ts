import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { CurrentUser, Public, UserTypes } from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { CatalogQueries } from '../products/catalog.public';
import { RatesService } from './rates.service';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const KEY = /^[a-z0-9]+([-_][a-z0-9]+)*$/;
const MAX_ALERTS = 20;

class HistoryQuery {
  @Matches(KEY) category!: string;
  @IsOptional() @Matches(SLUG) lender?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(7) @Max(730) days?: number;
}
class CreateAlertDto {
  @IsOptional() @Matches(SLUG) productSlug?: string;
  @IsOptional() @Matches(KEY) categoryKey?: string;
  /** Notify when the lowest advertised rate falls by at least this many basis points. */
  @IsInt() @Min(5) @Max(500) thresholdBps!: number;
  @IsOptional() @IsIn(['EMAIL', 'SMS', 'WHATSAPP', 'PUSH']) channel?:
    'EMAIL' | 'SMS' | 'WHATSAPP' | 'PUSH';
}

@ApiTags('rates')
@Public()
@Controller({ path: 'rates', version: '1' })
export class RatesPublicController {
  constructor(private readonly rates: RatesService) {}

  // Declared before ':category' so the literal path wins.
  @Get('history')
  @Header('Cache-Control', 'public, max-age=300, s-maxage=900')
  async history(@Query() q: HistoryQuery) {
    const r = await this.rates.history(q.category, q.lender, q.days ?? 180);
    if (!r) throw new NotFoundException();
    return r;
  }

  @Get(':category')
  @Header('Cache-Control', 'public, max-age=300, s-maxage=900')
  async category(@Param('category') category: string) {
    const r = KEY.test(category) ? await this.rates.byCategory(category) : null;
    if (!r) throw new NotFoundException();
    return r;
  }
}

@ApiTags('price-alerts')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/price-alerts', version: '1' })
export class PriceAlertsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogQueries,
    private readonly rates: RatesService,
  ) {}

  private async customerId(u: AuthUser): Promise<string> {
    const c = await this.prisma.customer.findUnique({
      where: { userId: u.id },
      select: { id: true, anonymizedAt: true },
    });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c.id;
  }

  @Post()
  async create(@Body() dto: CreateAlertDto, @CurrentUser() u: AuthUser) {
    if (!!dto.productSlug === !!dto.categoryKey)
      throw new ConflictException('Provide exactly one of productSlug or categoryKey');
    const customerId = await this.customerId(u);
    if ((await this.prisma.priceAlert.count({ where: { customerId, active: true } })) >= MAX_ALERTS)
      throw new ConflictException(`You can keep up to ${MAX_ALERTS} active alerts`);
    let productId: string | null = null;
    let categoryId: string | null = null;
    if (dto.productSlug) {
      const p = await this.prisma.product.findFirst({
        where: {
          AND: [
            await this.catalog.visibleWhere(),
            { slug: dto.productSlug },
            { loan: { isNot: null } },
          ],
        },
        select: { id: true },
      });
      if (!p) throw new NotFoundException('Product not found');
      productId = p.id;
    } else {
      const c = await this.prisma.productCategory.findFirst({
        where: { key: dto.categoryKey, active: true, vertical: 'LOAN' },
        select: { id: true },
      });
      if (!c) throw new NotFoundException('Category not found');
      categoryId = c.id;
    }
    const dup = await this.prisma.priceAlert.findFirst({
      where: { customerId, active: true, productId, categoryId },
    });
    if (dup) throw new ConflictException('You already watch this');
    // Make sure a baseline snapshot exists so the first real drop is detectable.
    await this.rates.snapshotPublished('alert-baseline', productId ? [productId] : undefined);
    const a = await this.prisma.priceAlert.create({
      data: {
        customerId,
        productId,
        categoryId,
        thresholdBps: dto.thresholdBps,
        channel: dto.channel ?? 'EMAIL',
      },
    });
    return { data: await this.view(a.id, customerId) };
  }

  private async view(id: string, customerId: string) {
    const rows = await this.list(customerId, id);
    return rows[0]!;
  }

  private async list(customerId: string, id?: string) {
    const alerts = await this.prisma.priceAlert.findMany({
      where: { customerId, active: true, ...(id ? { id } : {}) },
      orderBy: { createdAt: 'desc' },
      include: { product: { select: { name: true, slug: true } } },
    });
    const catIds = alerts.map((a) => a.categoryId).filter((x): x is string => !!x);
    const cats = catIds.length
      ? await this.prisma.productCategory.findMany({
          where: { id: { in: catIds } },
          select: { id: true, key: true, name: true },
        })
      : [];
    return alerts.map((a) => ({
      id: a.id,
      thresholdBps: a.thresholdBps,
      channel: a.channel,
      createdAt: a.createdAt,
      lastNotifiedAt: a.lastNotifiedAt,
      product: a.product,
      category: cats.find((c) => c.id === a.categoryId) ?? null,
    }));
  }

  @Get()
  async mine(@CurrentUser() u: AuthUser) {
    const customer = await this.prisma.customer.findUnique({
      where: { userId: u.id },
      select: { id: true },
    });
    if (!customer) throw new NotFoundException();
    const [alerts, notifications] = await Promise.all([
      this.list(customer.id),
      this.prisma.inAppNotification.findMany({
        where: { userId: u.id, kind: 'PRICE_ALERT' },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { id: true, title: true, body: true, link: true, readAt: true, createdAt: true },
      }),
    ]);
    return { data: { alerts, notifications } };
  }

  @Post('notifications/read')
  @HttpCode(200)
  async markRead(@CurrentUser() u: AuthUser) {
    const r = await this.prisma.inAppNotification.updateMany({
      where: { userId: u.id, kind: 'PRICE_ALERT', readAt: null },
      data: { readAt: new Date() },
    });
    return { data: { marked: r.count } };
  }

  @Delete(':id')
  @HttpCode(200)
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const customerId = await this.customerId(u);
    const r = await this.prisma.priceAlert.deleteMany({ where: { id, customerId } });
    if (r.count !== 1) throw new NotFoundException();
    return { data: { ok: true } };
  }
}
