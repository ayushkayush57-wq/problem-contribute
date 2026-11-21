import { describeCategory, FieldDef, FieldSection } from '../../products/category-schemas';
import { READ_MAP } from './read-map';
import { ColumnSpec, ColumnType, Group, Reader } from './types';

export type Family = 'loan' | 'insurance';

/**
 * Registry section -> completeness group. The registry's sections are the editor's tabs; the groups are the
 * operator's mental model (what a borrower or buyer compares). Keep this table in step with category-schemas.ts:
 * test/unit/column-specs.spec.ts fails on a section that has no group.
 */
export const SECTION_GROUP: Record<string, Group> = {
  // loans
  amount_rate: 'Fees & rates',
  charges_terms: 'Fees & rates',
  eligibility: 'Eligibility & documents',
  process: 'What the product gives',
  links: 'Eligibility & documents',
  // insurance
  cover_terms: 'What the product gives',
  claims_quality: 'Verdict & USPs',
  benefits_network: 'What the product gives',
  premium_docs: 'Fees & rates',
  // both
  category_details: 'What the product gives',
};

/** Format examples only. They show the storage convention and are never real provider figures. */
function exampleFor(d: FieldDef): string {
  switch (d.type) {
    case 'money':
      return '50000000 (paise, i.e. INR 5,00,000)';
    case 'percent':
      return '1050 (basis points, i.e. 10.50%)';
    case 'int':
      return d.unit ? `36 (${d.unit})` : '36';
    case 'bool':
      return 'true';
    case 'enum':
      return d.options?.[0]?.value ?? '';
    case 'list':
      return d.options?.length
        ? d.options
            .slice(0, 2)
            .map((o) => o.value)
            .join('\n')
        : 'first item\nsecond item';
    case 'intlist':
      return '5\n10';
    case 'url':
      return 'https://provider.example/document.pdf';
    case 'date':
      return '2026-04-01';
    case 'textarea':
      return 'One or two plain sentences copied from the provider document.';
    default:
      return 'Plain text as the provider words it';
  }
}

/** Fields where a stored 0 is a genuine published value (nil charge, no co-pay, no waiting period). */
export const ZERO_OK = new Set([
  'foreclosureChargeBps',
  'copayPercent',
  'waitingPeriodDays',
  'deductibleMinor',
  'moratoriumMonths',
  'processingFeeBpsMin',
  'processingFeeBpsMax',
  'spreadBps',
  'noClaimBonusBps',
  'ncbBps',
  // a child or savings plan can genuinely accept a newborn (entry age 0); no loan has a minimum age of 0
  'minEntryAge',
]);

const NUMERIC: ColumnType[] = ['money', 'percent', 'int', 'intlist'];
const YEAR_REQUIRED = /(claimSettlement|csr|solvency|incurredClaim|persistency|icr)/i;

function readersFor(model: string, field: string): Reader[] {
  return READ_MAP[model]?.[field] ?? [];
}

/** Text and textarea fields belong on the copy sheet; everything else (numbers, flags, lists, urls, dates) is structured. */
export const sheetOf = (t: ColumnType): 'copy' | 'structured' =>
  t === 'text' || t === 'textarea' ? 'copy' : 'structured';

function fromField(family: Family, s: FieldSection, d: FieldDef): ColumnSpec {
  const group = SECTION_GROUP[s.key];
  if (!group) throw new Error(`category-schemas section "${s.key}" has no completeness group`);
  const model = family === 'loan' ? 'LoanProductDetails' : 'InsuranceProductDetails';
  const isJson = s.target === 'categoryDetails';
  const type = d.type as ColumnType;
  return {
    key: isJson ? `categoryDetails.${d.key}` : `${family}.${d.key}`,
    label: d.label,
    group,
    sheet: sheetOf(type),
    type,
    // categoryDetails rows are rendered generically from the category's field list, so they are page-read by
    // construction; core fields are read only where the scan found the field name in page, engine or chatbot code.
    publicRead: isJson ? true : readersFor(model, d.key).length > 0,
    example: exampleFor(d),
    target: isJson
      ? { model, field: 'categoryDetails', jsonKey: d.key }
      : ({ model, field: d.key } as ColumnSpec['target']),
    unit: d.unit,
    options: d.options,
    min: d.min,
    max: d.max,
    zeroOk: ZERO_OK.has(d.key) || undefined,
    regulated: NUMERIC.includes(type),
    needsYear: YEAR_REQUIRED.test(d.key) || undefined,
    readBy: isJson ? [] : readersFor(model, d.key),
  };
}

/** Structured + prose columns that come from the category registry for one category. */
export function registryColumns(family: Family, categoryKey: string): ColumnSpec[] {
  const vertical = family === 'loan' ? 'LOAN' : 'INSURANCE';
  const seen = new Set<string>();
  const out: ColumnSpec[] = [];
  for (const s of describeCategory(categoryKey, vertical).sections) {
    for (const d of s.fields) {
      const c = fromField(family, s, d);
      if (seen.has(c.key)) continue; // a field can appear in two sections of the same schema
      seen.add(c.key);
      out.push(c);
    }
  }
  return out;
}
