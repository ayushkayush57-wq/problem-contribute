import { READ_MAP } from './read-map';
import { PRODUCT_COLUMNS } from './shared';
import { registryColumns } from './structured';
import { ColumnSpec } from './types';

/** Fee rows (processing, foreclosure, legal, stamp duty...): one LoanProductFee row per fee, stored as rows not columns. */
const FEES: ColumnSpec = {
  key: 'loan.fees',
  label: 'Fee schedule (one fee per line: kind | label | flat or percent)',
  group: 'Fees & rates',
  sheet: 'structured',
  type: 'rows',
  publicRead: true,
  example: 'PROCESSING | Processing fee | 150 bps',
  target: { model: 'LoanProductFee', field: 'label' },
  regulated: true,
  readBy: ['page', 'engine', 'chatbot'],
};

/** Loan structured sheet: numbers, flags, lists, urls and the fee schedule. */
export function loanStructured(categoryKey: string): ColumnSpec[] {
  return [
    ...PRODUCT_COLUMNS(Object.fromEntries(Object.entries(READ_MAP.Product ?? {}))).filter(
      (c) => c.sheet === 'structured',
    ),
    FEES,
    ...registryColumns('loan', categoryKey).filter((c) => c.sheet === 'structured'),
  ];
}
