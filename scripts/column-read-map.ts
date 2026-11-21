/**
 * Finds which product fields are actually READ by public pages, decision engines and the chatbot, by literal
 * field-name occurrence in source. Output feeds src/modules/catalog-data/column-specs/read-map.ts; the unit
 * test test/unit/column-specs.spec.ts re-runs the same scan so the committed map cannot go stale.
 *
 * Limits (stated, not hidden): this sees literal property names. A field rendered only through a dynamic key
 * (categoryDetails rows) is not detected here; those are treated as page-read separately, because the public
 * product page renders every described categoryDetails field generically.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Prisma } from '../src/generated/prisma/client';
import type { Reader } from '../src/modules/catalog-data/column-specs/types';
const ROOT = join(__dirname, '..');

const SOURCES: { reader: Reader; dirs: string[]; skip: RegExp }[] = [
  {
    reader: 'page',
    dirs: [
      'web/src/features/public',
      'web/src/features/insurance',
      'web/src/features/journeys',
      'web/src/features/discovery',
      'web/src/features/credit',
      'web/src/features/retention',
      // the public serializer decides which Product fields a page can read at all (e.g. metaTitle -> seo.title)
      'src/modules/products/catalog.public.ts',
    ],
    // type declarations and API clients list every field without reading it
    skip: /(\.test\.|\.spec\.|types\.ts$|api\.ts$|api-.*\.ts$|schema\.ts$|ld\.ts$)/,
  },
  {
    reader: 'engine',
    dirs: [
      'src/modules/eligibility',
      'src/modules/calculators',
      'src/modules/insurance-quotes',
      'src/modules/comparisons',
      'src/modules/products/cost-illustration.ts',
      'src/modules/rates',
      // the Apply hand-off redirect reads partnerApplyUrl
      'src/modules/tracking',
    ],
    skip: /(\.spec\.|\.dto\.ts$)/,
  },
  {
    reader: 'chatbot',
    dirs: ['src/modules/chatbot'],
    skip: /(\.spec\.|eval\/|\.dto\.ts$|\.admin\.controller)/,
  },
];

function walk(p: string, skip: RegExp, out: string[] = []): string[] {
  const abs = join(ROOT, p);
  let st;
  try {
    st = statSync(abs);
  } catch {
    return out;
  }
  if (st.isFile()) {
    if (/\.(ts|tsx)$/.test(abs) && !skip.test(abs)) out.push(abs);
    return out;
  }
  for (const e of readdirSync(abs)) walk(join(p, e), skip, out);
  return out;
}

export function modelFields(model: string): string[] {
  // Prisma 7's generated client exposes scalar field names as `<Model>ScalarFieldEnum` (there is no Prisma.dmmf).
  const e = (Prisma as unknown as Record<string, Record<string, string> | undefined>)[
    `${model}ScalarFieldEnum`
  ];
  if (!e) throw new Error(`unknown model ${model}`);
  return Object.values(e);
}

/** model -> field -> readers */
export function readMap(models = ['Product', 'LoanProductDetails', 'InsuranceProductDetails']) {
  const texts = SOURCES.map((s) => ({
    reader: s.reader,
    text: s.dirs
      .flatMap((d) => walk(d, s.skip))
      .map((f) => readFileSync(f, 'utf8'))
      .join('\n'),
  }));
  const out: Record<string, Record<string, Reader[]>> = {};
  for (const model of models) {
    out[model] = {};
    for (const field of modelFields(model)) {
      const re = new RegExp(`(?<![A-Za-z0-9_])${field}(?![A-Za-z0-9_])`);
      const readers = texts.filter((t) => re.test(t.text)).map((t) => t.reader);
      if (readers.length) out[model]![field] = readers;
    }
  }
  return out;
}

if (require.main === module) console.log(JSON.stringify(readMap(), null, 1));
