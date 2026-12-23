/**
 * Runs before `pnpm start:dev` so a fresh clone / `git pull` shows the full showcase catalogue with no manual steps:
 *   1. applies pending migrations (`prisma migrate deploy`)
 *   2. seeds the 50 showcase products when any are missing (`pnpm seed:showcase`)
 *   3. loads the real-lender loan catalogue when scripts/real-loans/data changed (`pnpm seed:real-loans`), and the
 *      real-insurer catalogue when scripts/real-insurance/data changed (`pnpm seed:real-insurance`)
 *   4. generates provider logos when a showcase provider has none (`pnpm seed:showcase-logos`; logos live in the
 *      gitignored .storage/ folder, so every machine needs its own)
 * The chatbot index rebuilds itself on API start-up, so it needs no step here.
 *
 * Development only (does nothing when NODE_ENV is production or test). Skip with DEV_BOOTSTRAP=false.
 * It never blocks the server: on any error it prints a warning and exits 0.
 */
import 'reflect-metadata';
import '../src/load-dev-env';
import { spawnSync } from 'node:child_process';
import { Client } from 'pg';

const EXPECTED_SHOWCASE_PRODUCTS = 50;

async function counts(url: string): Promise<{ products: number; noLogo: number }> {
  const db = new Client({ connectionString: url.replace(/[?&]schema=[^&]*/, '') });
  await db.connect();
  try {
    // showcase loans may be disabled on purpose (hidden behind the real-lender catalogue), so count them regardless
    const p = await db.query<{ n: string }>(
      "select count(*) n from products where slug like 'shw-%' and status = 'PUBLISHED'",
    );
    const l = await db.query<{ n: string }>(
      "select count(*) n from partners where public_id like 'prt_shw_%' and logo_media_id is null",
    );
    return { products: Number(p.rows[0]?.n ?? 0), noLogo: Number(l.rows[0]?.n ?? 0) };
  } finally {
    await db.end();
  }
}

async function main(): Promise<void> {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  if (nodeEnv !== 'development' || process.env.DEV_BOOTSTRAP === 'false') return;
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.warn('[dev-bootstrap] DATABASE_URL is not set (copy .env.example to .env); skipping.');
    return;
  }

  const migrate = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
  if (migrate.status !== 0) {
    console.warn(`[dev-bootstrap] prisma migrate deploy failed (is Postgres running? docker compose up -d postgres):\n${migrate.stderr || migrate.stdout}`);
    return;
  }

  const before = await counts(url);
  const needProducts = before.products < EXPECTED_SHOWCASE_PRODUCTS;
  const needShowcase = needProducts || before.noLogo > 0;
  // real-lender loans: (re)load whenever the JSON files changed since the last load
  const { loadRealLoans, REAL_LOANS_HASH_KEY } = await import('./real-loans/seed');
  const real = loadRealLoans();
  const needReal = real.items.length > 0 && (await settingValue(url, REAL_LOANS_HASH_KEY)) !== real.hash;
  const { loadRealInsurance, REAL_INSURANCE_HASH_KEY } = await import('./real-insurance/seed');
  const realIns = loadRealInsurance();
  const needRealIns =
    realIns.items.length > 0 && (await settingValue(url, REAL_INSURANCE_HASH_KEY)) !== realIns.hash;
  if (!needShowcase && !needReal && !needRealIns) {
    console.log(
      `[dev-bootstrap] up to date: ${before.products} showcase products, ${real.items.length} real loans, ${realIns.items.length} real insurance plans.`,
    );
    return;
  }

  console.log('[dev-bootstrap] setting up the catalogue (first run takes ~30s)...');
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../src/app.module');
  const { runShowcaseSeed } = await import('./seed-showcase');
  const { seedShowcaseLogos } = await import('./seed-showcase-logos');
  const { runRealLoansSeed } = await import('./seed-real-loans');
  const { runRealInsuranceSeed } = await import('./seed-real-insurance');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    if (needProducts) console.log(`[dev-bootstrap] ${await runShowcaseSeed(app)}`);
    if (needShowcase) console.log(`[dev-bootstrap] ${await seedShowcaseLogos(app)}`);
    // after the showcase step, so the fictional loans it may have created are hidden behind the real ones
    if (needReal || needProducts) console.log(`[dev-bootstrap] ${await runRealLoansSeed(app)}`);
    if (realIns.items.length && (needRealIns || needProducts))
      console.log(`[dev-bootstrap] ${await runRealInsuranceSeed(app)}`);
  } finally {
    await app.close();
  }
}

async function settingValue(url: string, key: string): Promise<unknown> {
  const db = new Client({ connectionString: url.replace(/[?&]schema=[^&]*/, '') });
  await db.connect();
  try {
    const r = await db.query<{ value: unknown }>('select value from system_settings where key = $1', [key]);
    return r.rows[0]?.value;
  } finally {
    await db.end();
  }
}

main().catch((e: unknown) => {
  console.warn('[dev-bootstrap] skipped after an error (the server will still start):', e);
  process.exitCode = 0;
});
