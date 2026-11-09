/**
 * Document OCR / extraction port (document vault). Rules every adapter obeys:
 *  - results carry `simulated` (true only for the dev/test simulator);
 *  - a full Aadhaar number is NEVER accepted back: only `aadhaarLast4`;
 *  - results are suggestions: the customer must confirm or edit them before they prefill anything.
 */
export interface OcrField {
  name: string;
  value: string;
  /** 0..10000 */
  confidenceBps: number;
}
export interface OcrResult {
  provider: string;
  simulated: boolean;
  fields: OcrField[];
  overallConfidenceBps: number;
}
export interface OcrRequest {
  kind: string;
  mime: string;
  data: Buffer;
  /** Opaque reference (vault document public id); no PII. */
  referenceId: string;
}
export interface OcrPort {
  readonly provider: string;
  readonly isSimulator: boolean;
  extract(req: OcrRequest): Promise<OcrResult>;
}
export const OCR_PORT = Symbol('OCR_PORT');

const MONEY = /^\d{1,13}$/;
const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AY = /^\d{4}-\d{2}$/;
const text = (max: number) => (v: string) => v.trim().length >= 1 && v.length <= max;
const re = (r: RegExp) => (v: string) => r.test(v);

/** Per document kind: the only field names accepted from an adapter or a customer edit, and how each value is validated. */
export const EXTRACTION_FIELDS: Record<string, Record<string, (v: string) => boolean>> = {
  PAN: {
    panNumber: re(/^[A-Z]{5}[0-9]{4}[A-Z]$/),
    fullName: text(100),
    dobYear: re(/^(19|20)\d{2}$/),
  },
  AADHAAR_MASKED: {
    aadhaarLast4: re(/^\d{4}$/),
    fullName: text(100),
    state: text(60),
    pincode: re(/^[1-9]\d{5}$/),
  },
  SALARY_SLIP: {
    employerName: text(100),
    fullName: text(100),
    month: re(YEAR_MONTH),
    grossMonthlyMinor: re(MONEY),
    netMonthlyMinor: re(MONEY),
  },
  BANK_STATEMENT: {
    accountLast4: re(/^\d{4}$/),
    bankName: text(60),
    periodFrom: re(DATE),
    periodTo: re(DATE),
    avgBalanceMinor: re(MONEY),
  },
  ITR: { assessmentYear: re(AY), fullName: text(100), grossTotalIncomeMinor: re(MONEY) },
  FORM16: { employerName: text(100), assessmentYear: re(AY), grossSalaryMinor: re(MONEY) },
  ADDRESS_PROOF: { pincode: re(/^[1-9]\d{5}$/), city: text(60), state: text(60) },
};

/** Fields whose full value is hidden from API views (the owner re-types the full value to correct them). */
export const SENSITIVE_FIELDS = new Set(['panNumber']);

/** Money-valued fields are digit strings of paise (`*Minor`); they may legitimately be 12 digits long. */
const isMoneyField = (name: string): boolean => name.endsWith('Minor');

export function isExtractable(kind: string): boolean {
  return kind in EXTRACTION_FIELDS;
}

/** Drops unknown fields and invalid values; returns the cleaned list. Defence in depth for every adapter. */
export function sanitizeOcrFields(kind: string, fields: OcrField[]): OcrField[] {
  const allowed = EXTRACTION_FIELDS[kind];
  if (!allowed) return [];
  const out: OcrField[] = [];
  const seen = new Set<string>();
  for (const f of fields) {
    const check = allowed[f.name];
    if (!check || seen.has(f.name) || !check(f.value)) continue;
    // a 12-digit number in a non-money field would be a full Aadhaar number: never keep it
    if (!isMoneyField(f.name) && /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/.test(f.value)) continue;
    seen.add(f.name);
    out.push({
      name: f.name,
      value: f.value,
      confidenceBps: Math.max(0, Math.min(10_000, Math.trunc(f.confidenceBps))),
    });
  }
  return out;
}
