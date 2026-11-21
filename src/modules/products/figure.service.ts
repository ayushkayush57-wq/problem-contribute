import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { Live } from '../seo/figures';
import { CatalogVisibility } from './catalog-visibility';

/**
 * The live numbers copy may quote. Computed from the same visibility rule the public site uses (samples excluded),
 * so a page that says "129 products" is counting exactly what the listing shows.
 */
@Injectable()
export class FigureService {
  private cache: { at: number; live: Live } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly visibility: CatalogVisibility,
  ) {}

  async live(): Promise<Live> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.live;
    const where = await this.visibility.where();
    const [total, loan, insurance, cats, lenders] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.count({ where: { AND: [where, { category: { vertical: 'LOAN' } }] } }),
      this.prisma.product.count({
        where: { AND: [where, { category: { vertical: 'INSURANCE' } }] },
      }),
      this.prisma.product.groupBy({ by: ['categoryId'], where, _count: { _all: true } }),
      this.prisma.product.findMany({ where, distinct: ['partnerId'], select: { partnerId: true } }),
    ]);
    const keys = await this.prisma.productCategory.findMany({
      where: { id: { in: cats.map((c) => c.categoryId) } },
      select: { id: true, key: true },
    });
    const live: Live = {
      'products.total': String(total),
      'products.loan': String(loan),
      'products.insurance': String(insurance),
      'providers.count': String(lenders.length),
    };
    for (const c of cats) {
      const k = keys.find((x) => x.id === c.categoryId)?.key;
      if (k) live[`category.${k}.count`] = String(c._count._all);
    }
    this.cache = { at: Date.now(), live };
    return live;
  }

  bust(): void {
    this.cache = null;
  }
}
