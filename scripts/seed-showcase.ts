/**
 * Local development / demo SHOWCASE catalogue. Refuses to run in production.
 *
 * Seeds 50 rich, fully-populated products (25 loans + 25 insurance) across every category, offered by FICTIONAL
 * providers. Every product is `isSample: true`, so public queries hide it unless PUBLIC_INCLUDE_SAMPLES is on
 * (the default in NODE_ENV=development; env validation refuses it in production). Figures are realistic in shape
 * for the Indian market but invented.
 *
 * It retires the older "[DEV SAMPLE]" products (status ARCHIVED, disabled) so the site shows only the showcase set.
 * `pnpm start:dev` runs it automatically (scripts/dev-bootstrap.ts) when the showcase products are missing.
 *
 * Usage: pnpm seed:showcase            (creates what is missing)
 *        pnpm seed:showcase -- --refresh   (retires and recreates the showcase products)
 */
import 'reflect-metadata';
import '../src/load-dev-env';
import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { seedLoans } from './showcase/loans';
import { seedInsurance } from './showcase/insurance';
import { ShowcaseCtx } from './showcase/types';

/** Every category the showcase uses, so it also works on a database that only ran `pnpm seed:dev`. */
const CATEGORIES: [key: string, name: string, vertical: 'LOAN' | 'INSURANCE'][] = [
  ['personal_loan', 'Personal Loan', 'LOAN'],
  ['home_loan', 'Home Loan', 'LOAN'],
  ['loan_against_property', 'Loan Against Property', 'LOAN'],
  ['business_loan', 'Business Loan', 'LOAN'],
  ['education_loan', 'Education Loan', 'LOAN'],
  ['car_loan', 'Car Loan', 'LOAN'],
  ['two_wheeler_loan', 'Two-Wheeler Loan', 'LOAN'],
  ['gold_loan', 'Gold Loan', 'LOAN'],
  ['loan_against_securities', 'Loan Against Securities', 'LOAN'],
  ['home_loan_balance_transfer', 'Balance Transfer', 'LOAN'],
  ['credit_card', 'Credit Cards', 'LOAN'],
  ['health_insurance', 'Health Insurance', 'INSURANCE'],
  ['term_insurance', 'Term Insurance', 'INSURANCE'],
  ['car_insurance', 'Car Insurance', 'INSURANCE'],
  ['two_wheeler_insurance', 'Two-Wheeler Insurance', 'INSURANCE'],
  ['travel_insurance', 'Travel Insurance', 'INSURANCE'],
  ['home_insurance', 'Home Insurance', 'INSURANCE'],
  ['personal_accident_insurance', 'Personal Accident Insurance', 'INSURANCE'],
  ['critical_illness_insurance', 'Critical Illness Insurance', 'INSURANCE'],
  ['savings_insurance', 'Savings and Guaranteed Plans', 'INSURANCE'],
];

/** Staff user recorded as creator. Falls back to a non-login system user so the seed works before create-admin. */
async function seedUserId(prisma: PrismaService): Promise<string> {
  const staff = await prisma.user.findFirst({ where: { type: 'STAFF' }, orderBy: { createdAt: 'asc' } });
  if (staff) return staff.id;
  const email = 'showcase-seed@localhost.invalid';
  const u = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { type: 'STAFF', email, fullName: 'Showcase seed (system, no login)' },
  });
  return u.id;
}

export async function runShowcaseSeed(app: INestApplicationContext, refresh = false): Promise<string> {
  if (process.env.NODE_ENV === 'production') throw new Error('seed-showcase must not run in production');
  const prisma = app.get(PrismaService);
  const adminId = await seedUserId(prisma);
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

  for (const [i, [key, name, vertical]] of CATEGORIES.entries())
    await prisma.productCategory.upsert({ where: { key }, update: {}, create: { key, name, vertical, sortOrder: i } });
  const cats = new Map((await prisma.productCategory.findMany()).map((c) => [c.key, c.id]));
  const ctx: ShowcaseCtx = { prisma, adminId, now, refresh, cats };

  const loans = await seedLoans(ctx);
  const insurance = await seedInsurance(ctx);

  await prisma.systemSetting.upsert({
    where: { key: 'compliance.insurance_distribution_enabled' },
    update: { value: true },
    create: { key: 'compliance.insurance_distribution_enabled', value: true },
  });
  return `showcase seeded: ${loans} loan + ${insurance} insurance products created; ${old.length} old dev samples archived`;
}

if (require.main === module) {
  void (async () => {
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
    try {
      console.log(await runShowcaseSeed(app, process.argv.includes('--refresh')));
    } finally {
      await app.close();
    }
  })().catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  });
}
