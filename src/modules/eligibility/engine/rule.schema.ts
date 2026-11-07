import { z } from 'zod';

/**
 * Eligibility rule document, format v1. Stored as JSON in ProductEligibilityRule.rule.
 * Every section and every field is optional: a missing field means "no restriction", never "zero".
 * Money is in paise (integers), rates and shares in basis points, ages in whole years, durations in months.
 * Unknown keys are rejected so a typo in a rule can never silently disable a check.
 * Full documentation: docs/e4-eligibility.md
 */
export const RULE_SCHEMA_VERSION = 1;

export const CITY_TIERS = ['T1', 'T2', 'T3'] as const;
export type CityTier = (typeof CITY_TIERS)[number];

export const EMPLOYMENT_TYPES = [
  'SALARIED',
  'SELF_EMPLOYED_PROFESSIONAL',
  'SELF_EMPLOYED_BUSINESS',
  /** umbrella that matches both self-employed kinds */
  'SELF_EMPLOYED',
] as const;

const paise = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const months = z.number().int().min(0).max(1200);
const age = z.number().int().min(18).max(100);
const code = z.string().trim().min(1).max(40);
const codes = z.array(code).max(60);
const pincodePrefix = z.string().regex(/^[1-9]\d{1,5}$/, 'pincode prefix of 2 to 6 digits');

export const ruleSchema = z
  .strictObject({
    schemaVersion: z.literal(RULE_SCHEMA_VERSION),
    age: z
      .strictObject({
        min: age.optional(),
        max: age.optional(),
        /** age on the last EMI (age now + tenure) must not exceed this */
        maxAtMaturity: age.optional(),
      })
      .optional(),
    income: z
      .strictObject({
        /** net monthly income, any city tier */
        minMonthlyNetMinor: paise.optional(),
        /** overrides minMonthlyNetMinor for the given city tier */
        byCityTierMinor: z
          .strictObject({
            T1: paise.optional(),
            T2: paise.optional(),
            T3: paise.optional(),
          })
          .optional(),
        minAnnualTurnoverMinor: paise.optional(),
        minAnnualProfitMinor: paise.optional(),
        /** an income within this many bps below the minimum gives MAYBE instead of NOT_ELIGIBLE (default 0 = hard) */
        nearMissBps: z.number().int().min(0).max(3000).optional(),
      })
      .optional(),
    employment: z
      .strictObject({
        types: z.array(z.enum(EMPLOYMENT_TYPES)).max(4).optional(),
        employerCategories: codes.optional(),
        minWorkExperienceMonths: months.optional(),
        minBusinessVintageMonths: months.optional(),
      })
      .optional(),
    location: z
      .strictObject({
        cityTiers: z.array(z.enum(CITY_TIERS)).max(3).optional(),
        /** city names (case-insensitive); an applicant who did not give a city gets MAYBE */
        cities: codes.optional(),
        states: codes.optional(),
        pincodePrefixes: z.array(pincodePrefix).max(500).optional(),
        excludedPincodePrefixes: z.array(pincodePrefix).max(500).optional(),
      })
      .optional(),
    credit: z
      .strictObject({
        minScore: z.number().int().min(300).max(900).optional(),
        /** lowest acceptable band, e.g. "700-749" or "700+" */
        minScoreBand: z.string().trim().max(20).optional(),
        /** true: a missing score is NOT_ELIGIBLE; default false: a missing score gives MAYBE */
        required: z.boolean().optional(),
      })
      .optional(),
    obligations: z
      .strictObject({
        /** fixed obligations to income ceiling (existing EMIs + the new EMI) */
        foirBps: z.number().int().min(1000).max(9000).optional(),
      })
      .optional(),
    property: z
      .strictObject({
        maxLtvBps: z.number().int().min(1000).max(10_000).optional(),
        minValueMinor: paise.optional(),
        propertyTypes: codes.optional(),
      })
      .optional(),
    loan: z
      .strictObject({
        minAmountMinor: paise.optional(),
        maxAmountMinor: paise.optional(),
        minTenureMonths: months.optional(),
        maxTenureMonths: months.optional(),
      })
      .optional(),
    segments: z
      .strictObject({
        /** the applicant must have at least one of these segment flags */
        requireAny: codes.optional(),
        /** the applicant must have none of these */
        exclude: codes.optional(),
      })
      .optional(),
    notes: z.string().max(500).optional(),
  })
  .superRefine((r, ctx) => {
    const pair = (path: (string | number)[], lo?: number, hi?: number): void => {
      if (lo !== undefined && hi !== undefined && lo > hi)
        ctx.addIssue({ code: 'custom', path, message: 'minimum is greater than maximum' });
    };
    pair(['age', 'min'], r.age?.min, r.age?.max);
    pair(['age', 'max'], r.age?.max, r.age?.maxAtMaturity);
    pair(['loan', 'minAmountMinor'], r.loan?.minAmountMinor, r.loan?.maxAmountMinor);
    pair(['loan', 'minTenureMonths'], r.loan?.minTenureMonths, r.loan?.maxTenureMonths);
  });

export type EligibilityRule = z.infer<typeof ruleSchema>;

export function parseRule(
  input: unknown,
): { ok: true; rule: EligibilityRule } | { ok: false; errors: string[] } {
  const r = ruleSchema.safeParse(input);
  if (r.success) return { ok: true, rule: r.data };
  return {
    ok: false,
    errors: r.error.issues.map((i) => `${i.path.join('.') || '(rule)'}: ${i.message}`),
  };
}

/** JSON Schema of the rule format (served to the admin editor and used in docs). */
export function ruleJsonSchema(): unknown {
  return z.toJSONSchema(ruleSchema);
}
