/**
 * Runs before `pnpm start:dev` so a fresh clone / `git pull` shows the full showcase catalogue with no manual steps:
 *   1. applies pending migrations (`prisma migrate deploy`)
 *   2. seeds the 50 showcase products when any are missing (`pnpm seed:showcase`)
 *   3. generates provider logos when a showcase provider has none (`pnpm seed:showcase-logos`; logos live in the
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
    const p = await db.query<{ n: string }>(
      "select count(*) n from products where slug like 'shw-%' and status = 'PUBLISHED' and enabled",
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
  if (!needProducts && before.noLogo === 0) {
    console.log(`[dev-bootstrap] up to date: ${before.products} showcase products.`);
    return;
  }

  console.log('[dev-bootstrap] setting up the showcase catalogue (first run takes ~30s)...');
  const { NestFactory } = await import('@nestjs/core');
  const { AppModule } = await import('../src/app.module');
  const { runShowcaseSeed } = await import('./seed-showcase');
  const { seedShowcaseLogos } = await import('./seed-showcase-logos');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    if (needProducts) console.log(`[dev-bootstrap] ${await runShowcaseSeed(app)}`);
    console.log(`[dev-bootstrap] ${await seedShowcaseLogos(app)}`);
  } finally {
    await app.close();
  }
}

main().catch((e: unknown) => {
  console.warn('[dev-bootstrap] skipped after an error (the server will still start):', e);
  process.exitCode = 0;
});
