import { READ_MAP } from './read-map';
import { PRODUCT_COLUMNS } from './shared';
import { registryColumns } from './structured';
import { ColumnSpec } from './types';

/** Insurance copy sheet: product-level prose plus the registry's text fields for the category. */
export function insuranceCopy(categoryKey: string): ColumnSpec[] {
  return [
    ...PRODUCT_COLUMNS(Object.fromEntries(Object.entries(READ_MAP.Product ?? {}))).filter(
      (c) => c.sheet === 'copy',
    ),
    ...registryColumns('insurance', categoryKey).filter((c) => c.sheet === 'copy'),
  ];
}
