import { Inject, Injectable } from '@nestjs/common';
import { excludeSamples } from '../../common/sample-products';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { Prisma } from '../../generated/prisma/client';
import { SettingsService } from '../settings/settings.service';

/**
 * The one definition of "a product the public may see": published, enabled, not a sample, partner still approved,
 * category active, and (insurance only) the compliance switch on. Everything public reads through this, so counts,
 * listings, the sitemap and quoted figures can never disagree about what exists.
 */
@Injectable()
export class CatalogVisibility {
  constructor(
    private readonly settings: SettingsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async where(): Promise<Prisma.ProductWhereInput> {
    const ins = await this.settings.get<boolean>('compliance.insurance_distribution_enabled');
    return {
      status: 'PUBLISHED',
      enabled: true,
      ...excludeSamples(this.env),
      partner: { status: 'APPROVED' },
      category: { active: true, ...(ins ? {} : { vertical: { not: 'INSURANCE' as const } }) },
    };
  }
}
