import { insuranceCopy } from './insurance.copy';
import { insuranceStructured } from './insurance.structured';
import { loanCopy } from './loan.copy';
import { loanStructured } from './loan.structured';
import { Family } from './structured';
import { ColumnSpec, GROUPS, Group } from './types';

export * from './types';
export type { Family } from './structured';

/** Every column for one category, both sheets. `categoryKey` is a product_categories.key such as personal_loan. */
export function columnsFor(
  family: Family,
  categoryKey: string,
  sheet?: 'copy' | 'structured',
): ColumnSpec[] {
  const copy = family === 'loan' ? loanCopy(categoryKey) : insuranceCopy(categoryKey);
  const structured =
    family === 'loan' ? loanStructured(categoryKey) : insuranceStructured(categoryKey);
  return sheet === 'copy' ? copy : sheet === 'structured' ? structured : [...copy, ...structured];
}

/** Count columns per group, for the Phase 2 acceptance report and the fill-in screen's group tabs. */
export function countByGroup(cols: ColumnSpec[]): Record<Group, { total: number; scored: number }> {
  const out = Object.fromEntries(GROUPS.map((g) => [g, { total: 0, scored: 0 }])) as Record<
    Group,
    { total: number; scored: number }
  >;
  for (const c of cols) {
    out[c.group].total += 1;
    if (c.publicRead) out[c.group].scored += 1;
  }
  return out;
}
