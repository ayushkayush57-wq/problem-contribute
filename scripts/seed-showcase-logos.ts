/**
 * Local development / demo: gives every provider WITHOUT a real logo a generated SVG monogram logo
 * (brand initials on a distinct colour), stored through the normal media mechanism (StoragePort +
 * media_assets) and linked via partners.logo_media_id, so the public API returns `provider.logoUrl`.
 * Refuses to run in production.
 *
 * - Covers the fictional showcase providers (publicId `prt_shw_*`, created by `pnpm seed:showcase`) and every
 *   other existing partner that has no logo. Providers that do not exist yet are simply reported and skipped:
 *   run it again after `pnpm seed:showcase`.
 * - Never replaces a real (uploaded) logo: only partners with no logo, or with a logo this script generated
 *   (filename `monogram-*`), are touched.
 * - Idempotent: unchanged logos are skipped. When a monogram changes (name or colour), a NEW media asset is
 *   created (media is served `immutable`, so ids are never reused for different bytes) and the old one removed.
 *
 * Usage: pnpm seed:showcase-logos
 */
import 'reflect-metadata';
import '../src/load-dev-env';
import { createHash } from 'node:crypto';
import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { STORAGE_PORT, StoragePort } from '../src/integrations/ports';

const MONOGRAM_PREFIX = 'monogram-';

/** Curated, mutually distinct brand colours [from, to] (all pass white-text contrast). */
const PALETTE: [string, string][] = [
  ['#1f5bff', '#0b3bd1'], // royal blue
  ['#0f9d77', '#08795b'], // emerald
  ['#e8590c', '#c2410c'], // orange
  ['#7c3aed', '#5b21b6'], // violet
  ['#db2777', '#9d174d'], // magenta
  ['#0e7490', '#155e75'], // teal
  ['#b45309', '#92400e'], // amber brown
  ['#4338ca', '#312e81'], // indigo
  ['#be123c', '#881337'], // crimson
  ['#15803d', '#14532d'], // forest
  ['#0369a1', '#0c4a6e'], // ocean
  ['#9333ea', '#6b21a8'], // purple
  ['#c2410c', '#7c2d12'], // rust
  ['#0f766e', '#134e4a'], // deep teal
  ['#1d4ed8', '#1e3a8a'], // cobalt
  ['#a21caf', '#701a75'], // fuchsia
];

const STOP = new Set([
  'the', 'of', 'and', '&', 'ltd', 'limited', 'pvt', 'private', 'co', 'company', 'corp', 'inc', 'sample',
]);

/** "[DEV SAMPLE] Aster Insurance" -> "AI"; "Northwind" -> "NO". */
export function initialsOf(name: string): string {
  const words = name
    .replace(/\[[^\]]*\]/g, ' ')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w && !STOP.has(w.toLowerCase()));
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** Drops bracketed markers such as "[DEV SAMPLE] ". */
function cleanName(name: string): string {
  return name.replace(/\[[^\]]*\]\s*/g, '').trim();
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function monogramSvg(name: string, colour: [string, string]): string {
  const ini = esc(initialsOf(name));
  const [from, to] = colour;
  const size = ini.length > 1 ? 50 : 60;
  const label = esc(cleanName(name));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128" role="img" aria-label="${label} logo">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs>
<rect width="128" height="128" rx="30" fill="url(#g)"/>
<circle cx="104" cy="22" r="36" fill="#fff" fill-opacity=".10"/>
<rect x="5" y="5" width="118" height="118" rx="26" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="2"/>
<text x="64" y="66" text-anchor="middle" dominant-baseline="central" font-family="Inter, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="${size}" font-weight="800" letter-spacing="-1" fill="#fff">${ini}</text>
</svg>
`;
}

/** Generates the logos using an existing Nest context (left open). Returns a one-line summary. */
export async function seedShowcaseLogos(app: INestApplicationContext): Promise<string> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('seed-showcase-logos must not run in production');
  {
    const prisma = app.get(PrismaService);
    const storage = app.get<StoragePort>(STORAGE_PORT);
    const admin = await prisma.user.findFirst({
      where: { type: 'STAFF' },
      orderBy: { createdAt: 'asc' },
    });
    if (!admin) throw new Error('No staff user found: run pnpm create-admin / pnpm seed:dev first');

    // Stable order so each provider keeps its colour; showcase providers first so they get the first colours.
    const partners = (
      await prisma.partner.findMany({
        select: { id: true, publicId: true, displayName: true, logoMediaId: true },
      })
    ).sort(
      (a, b) =>
        Number(!a.publicId.startsWith('prt_shw_')) - Number(!b.publicId.startsWith('prt_shw_')) ||
        a.publicId.localeCompare(b.publicId),
    );
    const showcase = partners.filter((p) => p.publicId.startsWith('prt_shw_'));
    if (showcase.length === 0)
      console.log(
        'note: no showcase providers (prt_shw_*) exist yet - run `pnpm seed:showcase`, then run this again.',
      );

    const current = await prisma.mediaAsset.findMany({
      where: { id: { in: partners.flatMap((p) => (p.logoMediaId ? [p.logoMediaId] : [])) } },
      select: { id: true, filename: true, sha256: true, storageKey: true },
    });
    const byId = new Map(current.map((m) => [m.id, m]));

    let created = 0;
    let unchanged = 0;
    let keptReal = 0;
    for (const [i, p] of partners.entries()) {
      const existing = p.logoMediaId ? byId.get(p.logoMediaId) : undefined;
      if (p.logoMediaId && !existing?.filename.startsWith(MONOGRAM_PREFIX)) {
        keptReal++; // a real uploaded logo (or a dangling id we must not guess about)
        continue;
      }
      const svg = Buffer.from(monogramSvg(p.displayName, PALETTE[i % PALETTE.length]!), 'utf8');
      const sha256 = createHash('sha256').update(svg).digest('hex');
      if (existing && existing.sha256 === sha256) {
        unchanged++;
        continue;
      }
      const slug = p.publicId.replace(/[^\w-]/g, '_');
      const key = `media/${MONOGRAM_PREFIX}${slug}-${sha256.slice(0, 12)}.svg`;
      await storage.put(key, svg);
      const asset = await prisma.mediaAsset.create({
        data: {
          storageKey: key,
          filename: `${MONOGRAM_PREFIX}${slug}.svg`,
          mime: 'image/svg+xml',
          sizeBytes: svg.length,
          altText: `${cleanName(p.displayName)} logo`.slice(0, 200),
          sha256,
          uploadedBy: admin.id,
        },
      });
      await prisma.partner.update({ where: { id: p.id }, data: { logoMediaId: asset.id } });
      if (existing) {
        // Our previous generated monogram for this partner; nothing else references it.
        const stillUsed = await prisma.partner.count({ where: { logoMediaId: existing.id } });
        if (stillUsed === 0) {
          await prisma.mediaAsset.delete({ where: { id: existing.id } });
          await storage.delete(existing.storageKey).catch(() => undefined);
        }
      }
      created++;
    }
    return (
      `showcase logos: ${created} generated/updated, ${unchanged} unchanged, ${keptReal} real logos kept ` +
      `(${partners.length} providers, ${showcase.length} showcase)`
    );
  }
}

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    console.log(await seedShowcaseLogos(app));
  } finally {
    await app.close();
  }
}

if (require.main === module) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exitCode = 1;
  });
}
