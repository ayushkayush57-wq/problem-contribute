import { Controller, Get, Header, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsOptional, Matches } from 'class-validator';
import { Public } from '../../common/decorators/auth.decorators';
import { DiscoveryService } from './discovery.service';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** Category keys may use underscores (personal_loan). */
const KEY = /^[a-z0-9]+([-_][a-z0-9]+)*$/;
class CategoryQuery {
  @IsOptional() @Matches(KEY) category?: string;
}

/** Public, cacheable, PII-free discovery data for lender, city and comparison pages. */
@ApiTags('discovery')
@Public()
@Controller({ version: '1' })
export class DiscoveryController {
  constructor(private readonly d: DiscoveryService) {}

  @Get('lenders')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  lenders() {
    return this.d.lenders();
  }

  @Get('lenders/:slug')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  async lender(@Param('slug') slug: string) {
    const r = SLUG.test(slug) ? await this.d.lender(slug) : null;
    if (!r) throw new NotFoundException();
    return r;
  }

  @Get('lender-comparisons/:pair')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  async compare(@Param('pair') pair: string, @Query() q: CategoryQuery) {
    if (!SLUG.test(pair)) throw new NotFoundException();
    const parts = pair.split('-vs-');
    for (let i = 1; i < parts.length; i++) {
      const r = await this.d.compareLenders(
        parts.slice(0, i).join('-vs-'),
        parts.slice(i).join('-vs-'),
        q.category,
      );
      if (r) return r;
    }
    throw new NotFoundException();
  }

  @Get('cities')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  cities(@Query() q: CategoryQuery) {
    return this.d.cities(q.category);
  }

  @Get('cities/:category/:city')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  async city(@Param('category') category: string, @Param('city') city: string) {
    const r = KEY.test(category) && SLUG.test(city) ? await this.d.city(category, city) : null;
    if (!r) throw new NotFoundException();
    return r;
  }
}
