import { Controller, Get, Header } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { PUBLIC_FEATURES } from './registry';

@ApiTags('public-features')
@Controller({ version: '1' })
export class PublicFeaturesController {
  constructor(
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
  ) {}

  private async disabled(): Promise<string[]> {
    const v = (await this.settings.get<string[]>('features.disabled')) ?? [];
    return v.filter((k) => PUBLIC_FEATURES.some((f) => f.key === k));
  }

  /** Which features are switched off. The site hides them; the API they call enforces its own rules regardless. */
  @Public()
  @Get('config/features')
  @Header('Cache-Control', 'public, max-age=30')
  async features() {
    return { data: { disabled: await this.disabled() } };
  }

  /** The inventory: each feature with its live switch, SEO pages, analytics use and where its copy is managed. */
  @ApiBearerAuth()
  @Get('admin/public-features')
  @RequirePermissions('settings:view')
  async inventory() {
    const off = new Set(await this.disabled());
    const since = new Date(Date.now() - 30 * 86_400_000);
    const rows = await Promise.all(
      PUBLIC_FEATURES.map(async (f) => {
        const seo = await this.prisma.$queryRaw<
          { n: bigint }[]
        >`SELECT count(*)::bigint AS n FROM seo_pages WHERE url ~ ${f.seoPattern}`;
        const uses = f.event
          ? await this.prisma.analyticsEvent.count({ where: { name: f.event, at: { gte: since } } })
          : null;
        return {
          key: f.key,
          label: f.label,
          enabled: !off.has(f.key),
          seoPages: Number(seo[0]?.n ?? 0),
          event: f.event,
          uses30d: uses,
          copy: f.copy,
        };
      }),
    );
    return { data: rows };
  }
}
