/**
 * Phase 2 acceptance report: columns per group for each family, and the entity field every column writes.
 *   pnpm exec ts-node scripts/column-spec-report.ts            summary
 *   pnpm exec ts-node scripts/column-spec-report.ts --map      full column -> entity field map
 */
import { Prisma } from '../src/generated/prisma/client';
import {
  columnsFor,
  countByGroup,
  Family,
  GROUPS,
  provenanceKey,
} from '../src/modules/catalog-data/column-specs';

const CATEGORIES: [Family, string][] = [
  ['loan', 'personal_loan'],
  ['loan', 'home_loan'],
  ['loan', 'gold_loan'],
  ['insurance', 'health_insurance'],
  ['insurance', 'term_insurance'],
  ['insurance', 'car_insurance'],
];

const scalar = (model: string): string[] =>
  Object.values(
    (Prisma as unknown as Record<string, Record<string, string> | undefined>)[
      `${model}ScalarFieldEnum`
    ] ?? {},
  );

for (const [family, key] of CATEGORIES) {
  const cols = columnsFor(family, key);
  const g = countByGroup(cols);
  console.log(
    `\n== ${family} / ${key}: ${cols.length} columns (${cols.filter((c) => c.sheet === 'copy').length} copy, ${cols.filter((c) => c.sheet === 'structured').length} structured), ${cols.filter((c) => c.publicRead).length} scored`,
  );
  for (const grp of GROUPS)
    console.log(
      `   ${grp.padEnd(26)} total ${String(g[grp].total).padStart(3)}  scored ${String(g[grp].scored).padStart(3)}`,
    );
  const unmapped = cols.filter((c) => {
    const t = c.target;
    if (
      t.model === 'LoanProductFee' ||
      t.model === 'InsuranceRider' ||
      t.model === 'ProductAttribute'
    )
      return false;
    return !scalar(t.model).includes(t.field);
  });
  console.log(
    `   columns whose target field does not exist: ${unmapped.length}${unmapped.length ? ' -> ' + unmapped.map((c) => c.key).join(', ') : ''}`,
  );
  if (process.argv.includes('--map'))
    for (const c of cols)
      console.log(
        `   ${c.sheet.padEnd(10)} ${provenanceKey(c).padEnd(46)} -> ${c.target.model}.${'jsonKey' in c.target ? `categoryDetails[${c.target.jsonKey}]` : 'attributeKey' in c.target ? `attribute(${c.target.attributeKey})` : c.target.field}`,
      );
}
