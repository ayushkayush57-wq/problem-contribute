import { z } from 'zod';

/**
 * INSURANCE_PRODUCTS import kind. Columns mirror InsuranceDetailsDto / ProductBaseDto so a row that
 * validates here is accepted by ProductsService.create. Money is integer paise; premiums are never
 * imported as numbers, only as indicative free text (`premiumNote`).
 */
const MONEY_MAX = 10_000_000_000_000;

const INSURANCE_BASE_HEADERS = [
  'categoryKey',
  'partnerPublicId',
  'name',
  'slug',
  'summary',
  'description',
  'policyType',
  'minCoverMinor',
  'maxCoverMinor',
  'minEntryAge',
  'maxEntryAge',
  'minTermYears',
  'maxTermYears',
  'premiumFrequencies',
  'premiumNote',
  'waitingPeriodDays',
  'copayPercent',
  'deductibleMinor',
  'roomRentLimit',
  'exclusions',
  'claimProcess',
  'renewalTerms',
  'documentsRequired',
  'disclaimers',
  'benefits',
  'partnerApplyUrl',
  'metaTitle',
  'metaDescription',
  'dataSource',
  'lastVerifiedAt',
] as const;

/** Wave-1 typed columns (all optional; older files without them stay valid). Booleans: true/false/yes/no. */
export const INSURANCE_EXTRA_HEADERS = [
  'uin',
  'claimSettlementRatioBps',
  'csrYear',
  'csrSource',
  'incurredClaimRatioBps',
  'solvencyRatioBps',
  'networkHospitalCount',
  'networkGarageCount',
  'preHospDays',
  'postHospDays',
  'dayCareCount',
  'restorationBenefit',
  'ayushCovered',
  'opdCovered',
  'maternityCovered',
  'lifelongRenewal',
  'freeLookDays',
  'premiumPaymentTerms',
  'payoutOptions',
  'smokerDifferentiated',
  'tripType',
  'geography',
  'idvMinMinor',
  'idvMaxMinor',
  'zeroDepAvailable',
  'ncbBps',
  'noClaimBonusBps',
  'premiumFromMinor',
  'premiumSource',
  'premiumAsOf',
  'brochureUrl',
  'policyWordingUrl',
  'riders',
] as const;
export const INSURANCE_HEADERS = [...INSURANCE_BASE_HEADERS, ...INSURANCE_EXTRA_HEADERS] as const;

export const INSURANCE_REQUIRED = [
  'categoryKey',
  'partnerPublicId',
  'name',
  'policyType',
  'dataSource',
  'lastVerifiedAt',
];

/** Optional free-form attribute columns: `attr_<key>`; key must be declared in the category attributeSchema. */
export const ATTR_COLUMN = /^attr_([a-z][a-z0-9_]{1,50})$/;
export const MAX_ATTR_COLUMNS = 60;

const INSURANCE_BASE_EXAMPLE: string[] = [
  'health_insurance',
  'prt_xxxxxxxx',
  'EXAMPLE ONLY Family Health Plan',
  '',
  'Example summary - replace with the insurer wording',
  '',
  'HEALTH',
  '50000000',
  '1000000000',
  '18',
  '65',
  '1',
  '1',
  'MONTHLY;YEARLY',
  'Indicative only - premium depends on age, city and insurer underwriting',
  '30',
  '10',
  '',
  'Single private room',
  'Pre-existing conditions for 48 months;Cosmetic surgery',
  'Cashless at network hospitals or reimbursement',
  'Renewable yearly; grace period per insurer policy',
  'id_proof;address_proof',
  'Insurance is subject to underwriting;This is not a quote',
  'Cashless hospitalisation;Day-care procedures',
  'https://insurer.example.test/apply',
  '',
  '',
  'EXAMPLE insurer brochure (replace)',
  '2026-01-15',
];
export const INSURANCE_EXAMPLE: string[] = [
  ...INSURANCE_BASE_EXAMPLE,
  ...INSURANCE_EXTRA_HEADERS.map(() => ''),
];

export const empty = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
const text = (min: number, max: number) => z.string().min(min).max(max);
export const optText = (max: number) => z.preprocess(empty, z.string().max(max).optional());
export const int = (min: number, max: number) =>
  z.preprocess(
    empty,
    z
      .string()
      .regex(/^\d{1,15}$/, 'must be a whole number (digits only, no decimals or signs)')
      .transform(Number)
      .pipe(z.number().min(min).max(max))
      .optional(),
  );
export const list = (maxItems: number, maxLen = 300) =>
  z.preprocess(
    (v) =>
      typeof v === 'string' && v.trim()
        ? v
            .split(';')
            .map((x) => x.trim())
            .filter(Boolean)
        : undefined,
    z.array(z.string().max(maxLen)).max(maxItems).optional(),
  );

export const isHttps = (s: string): boolean => {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.');
  } catch {
    return false;
  }
};

export const bool = z.preprocess((v) => {
  if (empty(v) === undefined) return undefined;
  const t = String(v).trim().toLowerCase();
  if (['true', 'yes', '1'].includes(t)) return true;
  if (['false', 'no', '0'].includes(t)) return false;
  return v;
}, z.boolean('must be true or false').optional());

const intList = (maxItems: number) =>
  z.preprocess(
    (v) =>
      typeof v === 'string' && v.trim()
        ? v
            .split(';')
            .map((x) => x.trim())
            .filter(Boolean)
        : undefined,
    z
      .array(
        z
          .string()
          .regex(/^\d{1,3}$/, 'must be whole numbers separated by ;')
          .transform(Number),
      )
      .max(maxItems)
      .optional(),
  );

const optHttps = z.preprocess(
  empty,
  z.string().max(500).refine(isHttps, 'must be an https:// URL without credentials').optional(),
);
const dateOnly = z.preprocess(
  empty,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
    .optional(),
);

const INSURANCE_EXTRA_SHAPE = {
  uin: optText(60),
  claimSettlementRatioBps: int(0, 10000),
  csrYear: int(2000, 2100),
  csrSource: optText(300),
  incurredClaimRatioBps: int(0, 100000),
  solvencyRatioBps: int(0, 100000),
  networkHospitalCount: int(0, 100000),
  networkGarageCount: int(0, 100000),
  preHospDays: int(0, 365),
  postHospDays: int(0, 365),
  dayCareCount: int(0, 2000),
  restorationBenefit: bool,
  ayushCovered: bool,
  opdCovered: bool,
  maternityCovered: bool,
  lifelongRenewal: bool,
  freeLookDays: int(0, 90),
  premiumPaymentTerms: intList(30),
  payoutOptions: list(12, 40),
  smokerDifferentiated: bool,
  tripType: optText(60),
  geography: list(60, 60),
  idvMinMinor: int(0, MONEY_MAX),
  idvMaxMinor: int(0, MONEY_MAX),
  zeroDepAvailable: bool,
  ncbBps: int(0, 10000),
  noClaimBonusBps: int(0, 100000),
  premiumFromMinor: int(0, MONEY_MAX),
  premiumSource: optText(300),
  premiumAsOf: dateOnly,
  brochureUrl: optHttps,
  policyWordingUrl: optHttps,
  riders: list(40, 120),
};

export const INSURANCE_SCHEMA = z
  .object({
    ...INSURANCE_EXTRA_SHAPE,
    categoryKey: text(2, 60),
    partnerPublicId: text(4, 60),
    name: text(3, 150),
    slug: z.preprocess(
      empty,
      z
        .string()
        .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'must be lowercase kebab-case')
        .max(90)
        .optional(),
    ),
    summary: optText(400),
    description: optText(10000),
    policyType: text(2, 60),
    minCoverMinor: int(0, MONEY_MAX),
    maxCoverMinor: int(0, MONEY_MAX),
    minEntryAge: int(0, 100),
    maxEntryAge: int(0, 100),
    minTermYears: int(1, 100),
    maxTermYears: int(1, 100),
    premiumFrequencies: list(12, 40),
    premiumNote: optText(1000),
    waitingPeriodDays: int(0, 3650),
    copayPercent: int(0, 100),
    deductibleMinor: int(0, MONEY_MAX),
    roomRentLimit: optText(500),
    exclusions: list(100),
    claimProcess: optText(3000),
    renewalTerms: optText(2000),
    documentsRequired: list(40),
    disclaimers: list(20),
    benefits: list(30),
    partnerApplyUrl: z.preprocess(
      empty,
      z.string().max(500).refine(isHttps, 'must be an https:// URL without credentials').optional(),
    ),
    metaTitle: optText(70),
    metaDescription: optText(170),
    dataSource: text(3, 300),
    lastVerifiedAt: z.string().superRefine((v, ctx) => {
      const okFormat =
        /^\d{4}-\d{2}-\d{2}$/.test(v) || z.string().datetime({ offset: true }).safeParse(v).success;
      if (!okFormat)
        return ctx.addIssue({
          code: 'custom',
          message: 'is required: YYYY-MM-DD or an ISO datetime with offset',
        });
      const t = new Date(v).getTime();
      if (Number.isNaN(t)) ctx.addIssue({ code: 'custom', message: 'is not a real date' });
      else if (t > Date.now() + 86_400_000)
        ctx.addIssue({ code: 'custom', message: 'cannot be in the future' });
    }),
  })
  .strict()
  .superRefine((d, ctx) => {
    const pairs: [keyof typeof d, keyof typeof d, string][] = [
      ['minCoverMinor', 'maxCoverMinor', 'minCoverMinor must be <= maxCoverMinor'],
      ['minEntryAge', 'maxEntryAge', 'minEntryAge must be <= maxEntryAge'],
      ['minTermYears', 'maxTermYears', 'minTermYears must be <= maxTermYears'],
      ['idvMinMinor', 'idvMaxMinor', 'idvMinMinor must be <= idvMaxMinor'],
    ];
    for (const [lo, hi, message] of pairs) {
      const a = d[lo];
      const b = d[hi];
      if (typeof a === 'number' && typeof b === 'number' && a > b)
        ctx.addIssue({ code: 'custom', path: [hi], message });
    }
  });

export type InsuranceRow = z.infer<typeof INSURANCE_SCHEMA>;

/** Cross-field rules that mirror the publish/save rules (a CSR is never accepted without its year and source). */
export function insuranceExtraProblems(d: InsuranceRow): string[] {
  const out: string[] = [];
  if (d.claimSettlementRatioBps !== undefined && (!d.csrYear || !d.csrSource))
    out.push('claimSettlementRatioBps: needs csrYear and csrSource');
  if (d.premiumFromMinor !== undefined && (!d.premiumSource || !d.premiumAsOf))
    out.push('premiumFromMinor: needs premiumSource and premiumAsOf');
  return out;
}

/** Spreadsheet formula characters at the start of a text cell (CWE-1236). Rejected on input, not just escaped on output. */
const FORMULA_START = /^[=+\-@\t\r]/;
export function formulaErrors(raw: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'string' || v === '') continue;
    const parts = [v, ...v.split(';').map((x) => x.trim())];
    if (parts.some((p) => FORMULA_START.test(p)))
      out.push(`${k}: must not start with = + - @ (spreadsheet formula characters are rejected)`);
  }
  return out;
}

export interface AttrDef {
  key: string;
  label?: string;
  type: 'number' | 'text' | 'bool';
  unit?: string;
}
export interface AttrValue {
  key: string;
  valueNum?: number;
  valueText?: string;
  valueBool?: boolean;
  unit?: string;
}

/** Parses the optional attr_<key> cells against the category's declared attributeSchema. */
export function parseAttributes(
  raw: Record<string, string>,
  schema: unknown,
): { attributes: AttrValue[]; errors: string[] } {
  const defs = new Map<string, AttrDef>();
  if (Array.isArray(schema))
    for (const s of schema as AttrDef[])
      if (s && typeof s.key === 'string' && ['number', 'text', 'bool'].includes(s.type))
        defs.set(s.key, s);
  const attributes: AttrValue[] = [];
  const errors: string[] = [];
  for (const [col, cell] of Object.entries(raw)) {
    const m = ATTR_COLUMN.exec(col);
    if (!m || cell === undefined || cell.trim() === '') continue;
    const key = m[1]!;
    const def = defs.get(key);
    if (!def) {
      errors.push(`${col}: "${key}" is not declared in this category's attribute schema`);
      continue;
    }
    const v = cell.trim();
    if (def.type === 'number') {
      if (!/^\d{1,15}(\.\d{1,4})?$/.test(v)) errors.push(`${col}: must be a non-negative number`);
      else attributes.push({ key, valueNum: Number(v), unit: def.unit });
    } else if (def.type === 'bool') {
      const b = ['true', 'yes', '1'].includes(v.toLowerCase())
        ? true
        : ['false', 'no', '0'].includes(v.toLowerCase())
          ? false
          : undefined;
      if (b === undefined) errors.push(`${col}: must be true or false`);
      else attributes.push({ key, valueBool: b });
    } else if (v.length > 500) errors.push(`${col}: at most 500 characters`);
    else attributes.push({ key, valueText: v, unit: def.unit });
  }
  return { attributes, errors };
}
