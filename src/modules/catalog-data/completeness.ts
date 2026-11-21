import { Prisma } from '../../generated/prisma/client';
import { ColumnSpec, GROUPS, Group, provenanceKey } from './column-specs';

/** What scoring and the audit read. Deliberately lighter than the editor's include (no rate slabs, no rule history). */
export const SCORE_INCLUDE = {
  loan: true,
  insurance: true,
  attributes: true,
  category: true,
  loanFees: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] },
  riders: { orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }] },
  partner: { select: { id: true, publicId: true, displayName: true, status: true } },
} satisfies Prisma.ProductInclude;
export type ScoredProduct = Prisma.ProductGetPayload<{ include: typeof SCORE_INCLUDE }>;

/** Per-field provenance as stored in products.field_sources (colon keys, never dots). */
export interface SourceEntry {
  url?: string;
  fact?: string;
  year?: number;
  note?: string;
  by?: string;
  at?: string;
}
export type SourceMap = Record<string, SourceEntry>;

export interface FieldRow {
  key: string;
  provenanceKey: string;
  label: string;
  group: Group;
  sheet: 'copy' | 'structured';
  type: ColumnSpec['type'];
  /** Counts toward the score: a public page, engine or the chatbot reads it. */
  scored: boolean;
  filled: boolean;
  value: unknown;
  regulated: boolean;
  /** Regulated and filled: has a source URL (and a year when the column needs one). Null when not applicable. */
  sourced: boolean | null;
  example: string;
}

export interface GroupScore {
  filled: number;
  total: number;
  pct: number;
}
export interface ProductScore {
  rows: FieldRow[];
  filled: number;
  total: number;
  pct: number;
  byGroup: Record<Group, GroupScore>;
}

/** The value a column holds on a product, read from whichever entity the column writes to. */
export function valueOf(col: ColumnSpec, p: ScoredProduct): unknown {
  const t = col.target;
  switch (t.model) {
    case 'Product':
      return (p as unknown as Record<string, unknown>)[t.field];
    case 'LoanProductDetails':
      return 'jsonKey' in t
        ? (p.loan?.categoryDetails as Record<string, unknown> | undefined)?.[t.jsonKey]
        : (p.loan as unknown as Record<string, unknown> | null)?.[t.field];
    case 'InsuranceProductDetails':
      return 'jsonKey' in t
        ? (p.insurance?.categoryDetails as Record<string, unknown> | undefined)?.[t.jsonKey]
        : (p.insurance as unknown as Record<string, unknown> | null)?.[t.field];
    case 'LoanProductFee':
      return p.loanFees;
    case 'InsuranceRider':
      return p.riders;
    case 'ProductAttribute':
      return p.attributes.find((a) => a.key === t.attributeKey)?.valueText ?? null;
  }
}

/**
 * "Filled" means the provider published something and we stored it. `false` is filled (an explicit "no");
 * `0` is filled here but the audit flags it on fields where 0 is not a legitimate value; blank text, an empty
 * list and null are empty. Empty is a valid state ("not published"), never a failure to hide.
 */
export function isFilled(v: unknown): boolean {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') return v.trim() !== '';
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

export function sourcedOk(col: ColumnSpec, filled: boolean, sources: SourceMap): boolean | null {
  if (!col.regulated || !filled) return null;
  const s = sources[provenanceKey(col)];
  if (!s?.url) return false;
  return col.needsYear ? typeof s.year === 'number' : true;
}

export function scoreProduct(cols: ColumnSpec[], p: ScoredProduct): ProductScore {
  const sources = (p.fieldSources ?? {}) as SourceMap;
  const rows: FieldRow[] = cols.map((c) => {
    const value = valueOf(c, p);
    const filled = isFilled(value);
    return {
      key: c.key,
      provenanceKey: provenanceKey(c),
      label: c.label,
      group: c.group,
      sheet: c.sheet,
      type: c.type,
      scored: c.publicRead,
      filled,
      value,
      regulated: c.regulated,
      sourced: sourcedOk(c, filled, sources),
      example: c.example,
    };
  });
  const scored = rows.filter((r) => r.scored);
  const byGroup = Object.fromEntries(
    GROUPS.map((g) => {
      const inG = scored.filter((r) => r.group === g);
      const filled = inG.filter((r) => r.filled).length;
      return [
        g,
        {
          filled,
          total: inG.length,
          pct: inG.length ? Math.round((filled / inG.length) * 100) : 100,
        },
      ];
    }),
  ) as Record<Group, GroupScore>;
  const filled = scored.filter((r) => r.filled).length;
  return {
    rows,
    filled,
    total: scored.length,
    pct: scored.length ? Math.round((filled / scored.length) * 100) : 100,
    byGroup,
  };
}

/** Mean of product percentages (each product weighs the same, whatever its column count). */
export function catalogueAverage(scores: { pct: number }[]): number {
  return scores.length ? Math.round(scores.reduce((a, s) => a + s.pct, 0) / scores.length) : 0;
}
