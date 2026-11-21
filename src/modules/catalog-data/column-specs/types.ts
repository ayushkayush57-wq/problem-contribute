/**
 * Column specifications for the product-data completeness engine (brief section 3).
 *
 * One spec = one thing an operator fills in for a product. The specs are split per product family
 * (loan, insurance) and per sheet:
 *   - copy        prose and page text (names, summaries, FAQs, meta, body)
 *   - structured  numbers, flags and lists the engines and comparison tables read
 *
 * Structured columns are DERIVED from category-schemas.ts (the existing single source of truth for
 * category fields) so the two can never disagree; this file adds the grouping, public-read flag,
 * provenance key and example that the completeness engine needs.
 */
export type Reader = 'page' | 'engine' | 'chatbot';

export const GROUPS = [
  'Identity',
  'Fees & rates',
  'What the product gives',
  'Eligibility & documents',
  'Verdict & USPs',
  'Questions',
  'Page & SEO',
  'Page body',
] as const;
export type Group = (typeof GROUPS)[number];

/** Stable slug per group, used as the prefix of a provenance key: `fees:minRateBps`. */
export const GROUP_SLUG: Record<Group, string> = {
  Identity: 'identity',
  'Fees & rates': 'fees',
  'What the product gives': 'gives',
  'Eligibility & documents': 'eligibility',
  'Verdict & USPs': 'verdict',
  Questions: 'questions',
  'Page & SEO': 'seo',
  'Page body': 'body',
};

export type ColumnType =
  | 'text'
  | 'textarea'
  | 'int'
  | 'money'
  | 'percent'
  | 'bool'
  | 'enum'
  | 'list'
  | 'intlist'
  | 'url'
  | 'date'
  | 'faqs'
  | 'rows';

/** The entity field a column writes to. `categoryDetails` columns write a key inside that JSON column. */
export type ColumnTarget =
  | { model: 'Product'; field: string }
  | { model: 'LoanProductDetails'; field: string }
  | { model: 'InsuranceProductDetails'; field: string }
  | { model: 'LoanProductFee' | 'InsuranceRider'; field: string }
  | {
      model: 'LoanProductDetails' | 'InsuranceProductDetails';
      field: 'categoryDetails';
      jsonKey: string;
    }
  | { model: 'ProductAttribute'; field: 'valueText'; attributeKey: string };

export interface ColumnSpec {
  /** Unique within a family+category. `<model-ish>.<field>`, never contains a dot-free ambiguity. */
  key: string;
  label: string;
  group: Group;
  sheet: 'copy' | 'structured';
  type: ColumnType;
  /**
   * True when a public page, engine or the chatbot actually reads the field. The completeness score only counts
   * these, so an operator is never asked to fill something nobody sees.
   */
  publicRead: boolean;
  /** Format example, NOT a real figure: shows the storage convention (paise, basis points, newline lists). */
  example: string;
  target: ColumnTarget;
  unit?: string;
  /** enum and constrained-list choices (from the category registry). */
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  /**
   * A literal 0 is a real published fact for this field ("nil foreclosure charge", "no co-pay"). For every other
   * numeric column the editor refuses 0: the eligibility engine reads 0 as "no requirement", so 0 must never stand
   * in for "not published" (leave the field empty instead).
   */
  zeroOk?: boolean;
  /**
   * Regulated figure: needs a source URL (and a year for claim-settlement, solvency, persistency) in provenance.
   * "Not published" is a valid state for these; 0 is never a stand-in for it.
   */
  regulated: boolean;
  /** Claim-settlement, incurred-claim, solvency and persistency figures must carry the year they describe. */
  needsYear?: boolean;
  /** Which kinds of reader use the field (empty for categoryDetails: rendered generically by the product page). */
  readBy: Reader[];
  /** Why the column is not (yet) read by any public page, when publicRead is false. */
  note?: string;
}

/** Provenance key convention: colon, never a dot (a dot is a path separator in JSON path queries). */
export const provenanceKey = (c: Pick<ColumnSpec, 'group' | 'target'>): string => {
  const t = c.target;
  const field =
    'jsonKey' in t
      ? `categoryDetails:${t.jsonKey}`
      : 'attributeKey' in t
        ? t.attributeKey
        : t.field;
  return `${GROUP_SLUG[c.group]}:${field}`;
};
