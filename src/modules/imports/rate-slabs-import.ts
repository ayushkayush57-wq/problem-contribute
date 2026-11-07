import { z } from 'zod';
import { empty } from './insurance-import';

/**
 * RATE_SLABS import kind (rate-card feed). One CSV row = one slab of a product's rate card.
 *
 * Units: `minIncome`, `minAmount`, `maxAmount` are WHOLE RUPEES (converted to paise on apply);
 * `rateBps` / `feeBps` are basis points (1050 = 10.50%). `version` groups the rows of one rate card: it must
 * be higher than every slab version the product already has. Applying a version makes it live from
 * `effectiveFrom` and ends the previous version at that moment.
 */
export const RATE_SLAB_HEADERS = [
  'productSlug',
  'version',
  'effectiveFrom',
  'minScore',
  'maxScore',
  'minIncome',
  'employerCategory',
  'minAmount',
  'maxAmount',
  'minTenure',
  'maxTenure',
  'rateBps',
  'feeBps',
] as const;
export const RATE_SLAB_REQUIRED = ['productSlug', 'version', 'effectiveFrom', 'rateBps'];
export const RATE_SLAB_EXAMPLE = [
  'example-personal-loan',
  '2',
  '2026-04-01',
  '750',
  '900',
  '50000',
  'CAT_A',
  '100000',
  '2500000',
  '12',
  '60',
  '1050',
  '100',
];

const MAX_RUPEES = 100_000_000_000; // 10,000 crore
const num = (min: number, max: number) =>
  z.preprocess(
    empty,
    z
      .string()
      .regex(/^\d{1,12}$/, 'must be a whole number (digits only)')
      .transform(Number)
      .pipe(z.number().min(min).max(max))
      .optional(),
  );
const required = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d{1,12}$/, 'is required: a whole number (digits only)')
    .transform(Number)
    .pipe(z.number().min(min).max(max));

export const RATE_SLAB_SCHEMA = z
  .object({
    productSlug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'must be a product slug'),
    version: required(1, 10000),
    effectiveFrom: z.string().superRefine((v, ctx) => {
      const ok =
        /^\d{4}-\d{2}-\d{2}$/.test(v) || z.string().datetime({ offset: true }).safeParse(v).success;
      if (!ok || Number.isNaN(new Date(v).getTime()))
        ctx.addIssue({ code: 'custom', message: 'is required: YYYY-MM-DD or ISO datetime' });
    }),
    minScore: num(300, 900),
    maxScore: num(300, 900),
    minIncome: num(0, MAX_RUPEES),
    employerCategory: z.preprocess(empty, z.string().max(60).optional()),
    minAmount: num(0, MAX_RUPEES),
    maxAmount: num(0, MAX_RUPEES),
    minTenure: num(1, 480),
    maxTenure: num(1, 480),
    rateBps: required(0, 10000),
    feeBps: num(0, 10000),
  })
  .strict()
  .superRefine((d, ctx) => {
    const pairs: [keyof typeof d, keyof typeof d][] = [
      ['minScore', 'maxScore'],
      ['minAmount', 'maxAmount'],
      ['minTenure', 'maxTenure'],
    ];
    for (const [lo, hi] of pairs) {
      const a = d[lo];
      const b = d[hi];
      if (typeof a === 'number' && typeof b === 'number' && a > b)
        ctx.addIssue({ code: 'custom', path: [hi], message: `${lo} must be <= ${hi}` });
    }
  });
export type RateSlabRow = z.infer<typeof RATE_SLAB_SCHEMA>;

/** Duplicate detection key: same product, version and profile dimensions. */
export const slabKey = (d: RateSlabRow): string =>
  [
    d.productSlug,
    d.version,
    d.minScore ?? '',
    d.maxScore ?? '',
    d.minIncome ?? '',
    (d.employerCategory ?? '').toLowerCase(),
    d.minAmount ?? '',
    d.maxAmount ?? '',
    d.minTenure ?? '',
    d.maxTenure ?? '',
  ].join('|');
