import { useState } from 'react';
import { cn } from '@/lib/utils';
import { categoryImage, categoryTint } from '../categoryImages';
import type { Vertical } from '../types';

const STOP = new Set(['the', 'of', 'and', 'ltd', 'limited', 'pvt', 'private', 'co', 'company', 'corp', 'inc', 'sample']);

/** "[DEV SAMPLE] Aster Insurance" -> "AI"; "Northwind" -> "NO". Mirrors scripts/seed-showcase-logos.ts. */
export function providerInitials(name: string): string {
  const words = name
    .replace(/\[[^\]]*\]/g, ' ')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w && !STOP.has(w.toLowerCase()));
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** Distinct brand-like gradients (white text passes contrast on all of them). */
const PALETTE: [string, string][] = [
  ['#1f5bff', '#0b3bd1'],
  ['#0f9d77', '#08795b'],
  ['#e8590c', '#c2410c'],
  ['#7c3aed', '#5b21b6'],
  ['#db2777', '#9d174d'],
  ['#0e7490', '#155e75'],
  ['#b45309', '#92400e'],
  ['#4338ca', '#312e81'],
  ['#be123c', '#881337'],
  ['#15803d', '#14532d'],
  ['#0369a1', '#0c4a6e'],
  ['#9333ea', '#6b21a8'],
];

/** Deterministic colour for a provider name (stable across renders and pages). */
export function providerColour(name: string): [string, string] {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

const SIZES = {
  sm: 'size-8 rounded-lg text-[11px]',
  md: 'size-12 rounded-2xl text-sm',
  lg: 'size-16 rounded-2xl text-lg',
} as const;

/**
 * Provider logo: the provider's uploaded/generated logo when `logoUrl` is set, otherwise (or if the
 * image fails to load) a deterministic initials monogram. Purely presentational.
 */
export function ProviderLogo({
  name,
  logoUrl,
  size = 'md',
  className,
  decorative = false,
}: {
  name: string;
  logoUrl?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
  /** True when the provider name is printed right next to it (avoids a duplicate announcement). */
  decorative?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const label = `${name.replace(/\[[^\]]*\]\s*/g, '')} logo`;
  const box = cn(
    'grid shrink-0 place-items-center overflow-hidden shadow-card ring-1 ring-black/5',
    SIZES[size],
    className,
  );
  if (logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt={decorative ? '' : label}
        loading="lazy"
        decoding="async"
        width={128}
        height={128}
        onError={() => setFailed(true)}
        className={cn(box, 'bg-surface object-contain')}
      />
    );
  }
  const [from, to] = providerColour(name);
  return (
    <span
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative || undefined}
      className={cn(box, 'font-display font-extrabold tracking-tight text-white')}
      style={{ background: `linear-gradient(135deg, ${from}, ${to})` }}
    >
      {providerInitials(name)}
    </span>
  );
}

/** Category artwork on a tinted stage with a fixed aspect ratio (no layout shift). */
export function CategoryArt({
  categoryKey,
  vertical,
  className,
  imgClassName,
  eager = false,
}: {
  categoryKey: string;
  vertical: Vertical;
  className?: string;
  imgClassName?: string;
  /** Above-the-fold use (detail hero): load eagerly. */
  eager?: boolean;
}) {
  const img = categoryImage(categoryKey, vertical);
  return (
    <div className={cn('cat-stage', categoryTint(vertical), className)}>
      <img
        src={img.src}
        alt={img.alt}
        width={384}
        height={384}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
        className={cn('cat-art size-full object-contain', imgClassName)}
      />
    </div>
  );
}
