/**
 * Local development / demo SHOWCASE catalogue. Refuses to run in production.
 *
 * Seeds 50 rich, fully-populated products (25 loans + 25 insurance) across every category, offered by FICTIONAL
 * providers. Every product is `isSample: true`, so public queries hide it unless PUBLIC_INCLUDE_SAMPLES=true
 * (which env validation refuses in production). Figures are realistic in shape for the Indian market but invented.
 *
 * It retires the older "[DEV SAMPLE]" products (status ARCHIVED, disabled) so the site shows only the showcase set.
 *
 * Usage: pnpm seed:showcase            (creates what is missing)
 *        pnpm seed:showcase -- --refresh   (retires and recreates the showcase products)
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { seedLoans } from './showcase/loans';
import { seedInsurance } from './showcase/insurance';
import { ShowcaseCtx } from './showcase/types';

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error('seed-showcase must not run in production');
  const refresh = process.argv.includes('--refresh');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  const prisma = app.get(PrismaService);
  const admin = await prisma.user.findFirstOrThrow({ where: { type: 'STAFF' }, orderBy: { createdAt: 'asc' } });
  const now = new Date();

  // Retire the old placeholder catalogue (rate_snapshots is append-only, so archive instead of delete).
  const old = await prisma.product.findMany({
    where: { name: { startsWith: '[DEV SAMPLE] ' }, status: { not: 'ARCHIVED' } },
    select: { id: true },
  });
  if (old.length)
    await prisma.product.updateMany({
      where: { id: { in: old.map((o) => o.id) } },
      data: { status: 'ARCHIVED', enabled: false },
    });

  const cats = new Map((await prisma.productCategory.findMany()).map((c) => [c.key, c.id]));
  const ctx: ShowcaseCtx = { prisma, adminId: admin.id, now, refresh, cats };

  const loans = await seedLoans(ctx);
  const insurance = await seedInsurance(ctx);

  await prisma.systemSetting.upsert({
    where: { key: 'compliance.insurance_distribution_enabled' },
    update: { value: true },
    create: { key: 'compliance.insurance_distribution_enabled', value: true },
  });
  console.log(
    `showcase seeded: ${loans} loan + ${insurance} insurance products created; ${old.length} old dev samples archived`,
  );
  await app.close();
}
void main();
