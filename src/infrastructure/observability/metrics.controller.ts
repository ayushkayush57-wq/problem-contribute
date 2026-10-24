import {
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  NotFoundException,
  UnauthorizedException,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { safeEqual } from '../../common/crypto/crypto.service';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { MetricsService } from './metrics.service';

@Public()
@SkipThrottle()
@Controller({ version: VERSION_NEUTRAL })
export class MetricsController {
  constructor(
    private readonly metrics: MetricsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** Scraped by Prometheus with a static bearer token. If no token is configured the endpoint does not exist. */
  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  @Header('Cache-Control', 'no-store')
  async scrape(@Headers('authorization') auth: string | undefined) {
    if (!this.env.METRICS_TOKEN) throw new NotFoundException();
    const given = auth?.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!given || !safeEqual(given, this.env.METRICS_TOKEN)) throw new UnauthorizedException();
    return this.metrics.render();
  }
}
