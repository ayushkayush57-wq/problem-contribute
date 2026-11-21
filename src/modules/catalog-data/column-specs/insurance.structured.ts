import { READ_MAP } from './read-map';
import { PRODUCT_COLUMNS } from './shared';
import { registryColumns } from './structured';
import { ColumnSpec } from './types';

/** Riders and add-ons: one InsuranceRider row each. */
const RIDERS: ColumnSpec = {
  key: 'insurance.riders',
  label: 'Riders and add-ons (one per line: key | label | premium note)',
  group: 'What the product gives',
  sheet: 'structured',
  type: 'rows',
  publicRead: true,
  example: 'zero_dep | Zero depreciation | priced at quote',
  target: { model: 'InsuranceRider', field: 'label' },
  regulated: false,
  readBy: ['page', 'engine', 'chatbot'],
};

/** Insurance structured sheet: numbers, flags, lists, urls and the rider list. */
export function insuranceStructured(categoryKey: string): ColumnSpec[] {
  return [
    ...PRODUCT_COLUMNS(Object.fromEntries(Object.entries(READ_MAP.Product ?? {}))).filter(
      (c) => c.sheet === 'structured',
    ),
    RIDERS,
    ...registryColumns('insurance', categoryKey).filter((c) => c.sheet === 'structured'),
  ];
}
