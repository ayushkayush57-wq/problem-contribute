/**
 * Loads the real-insurer catalogue from scripts/real-insurance/data/*.json (see scripts/real-insurance/seed.ts).
 *
 * Usage: pnpm seed:real-insurance                    (create / update, and hide the fictional showcase plans)
 *        pnpm seed:real-insurance -- --keep-samples  (leave showcase plans visible)
 *        pnpm seed:real-insurance -- --check         (validate the JSON files only, no database)
 */
import 'reflect-metadata';
import '../src/load-dev-env';
import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { loadRealInsurance, seedRealInsurance } from './real-insurance/seed';
import { seedUserId } from './seed-real-loans';

export async function runRealInsuranceSeed(
  app: INestApplicationContext,
  hideSampleInsurance = true,
): Promise<string> {
  const prisma = app.get(PrismaService);
  return seedRealInsurance(prisma, { adminId: await seedUserId(prisma), hideSampleInsurance });
}

if (require.main === module) {
  void (async () => {
    if (process.argv.includes('--check')) {
      const { items, errors } = loadRealInsurance();
      console.log(`${items.length} files read`);
      if (errors.length) {
        console.error(errors.map((e) => `- ${e}`).join('\n'));
        process.exitCode = 1;
      }
      return;
    }
    const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
    try {
      console.log(await runRealInsuranceSeed(app, !process.argv.includes('--keep-samples')));
    } finally {
      await app.close();
    }
  })().catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  });
}
