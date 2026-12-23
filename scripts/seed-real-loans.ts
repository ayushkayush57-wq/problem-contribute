/**
 * Loads the real-lender loan catalogue from scripts/real-loans/data/*.json (see scripts/real-loans/seed.ts).
 *
 * Usage: pnpm seed:real-loans                 (create / update, and hide the fictional showcase loans)
 *        pnpm seed:real-loans -- --keep-samples   (leave showcase loans visible)
 *        pnpm seed:real-loans -- --check          (validate the JSON files only, no database)
 */
import 'reflect-metadata';
import '../src/load-dev-env';
import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { loadRealLoans, seedRealLoans } from './real-loans/seed';

/** Staff user recorded as creator; falls back to a non-login system user so the seed works before create-admin. */
export async function seedUserId(prisma: PrismaService): Promise<string> {
  const staff = await prisma.user.findFirst({
    where: { type: 'STAFF' },
    orderBy: { createdAt: 'asc' },
  });
  if (staff) return staff.id;
  const email = 'showcase-seed@localhost.invalid';
  const u = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { type: 'STAFF', email, fullName: 'Showcase seed (system, no login)' },
  });
  return u.id;
}

export async function runRealLoansSeed(
  app: INestApplicationContext,
  hideSampleLoans = true,
): Promise<string> {
  const prisma = app.get(PrismaService);
  return seedRealLoans(prisma, { adminId: await seedUserId(prisma), hideSampleLoans });
}

if (require.main === module) {
  void (async () => {
    if (process.argv.includes('--check')) {
      const { items, errors } = loadRealLoans();
      console.log(`${items.length} files read`);
      if (errors.length) {
        console.error(errors.map((e) => `- ${e}`).join('\n'));
        process.exitCode = 1;
      }
      return;
    }
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
    try {
      console.log(await runRealLoansSeed(app, !process.argv.includes('--keep-samples')));
    } finally {
      await app.close();
    }
  })().catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  });
}
