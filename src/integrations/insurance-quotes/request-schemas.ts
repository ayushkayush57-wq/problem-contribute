/**
 * Canonical quote request per vertical (PRD 8.3). Money is integer paise; dates are YYYY-MM-DD.
 * Every schema is strict: unknown keys are rejected so nothing unvalidated reaches an insurer.
 */
import { z } from 'zod';

export const QUOTE_VERTICALS = ['health', 'term', 'car', 'two_wheeler', 'travel'] as const;
export type QuoteVertical = (typeof QUOTE_VERTICALS)[number];

/** Category keys the lead hand-off uses (created by the catalogue seed / admin). */
export const VERTICAL_CATEGORY_KEY: Record<QuoteVertical, string> = {
  health: 'health_insurance',
  term: 'term_insurance',
  car: 'car_insurance',
  two_wheeler: 'two_wheeler_insurance',
  travel: 'travel_insurance',
};

/** Catalogue `policyType` values (case-insensitive) that belong to each quote vertical. */
export const VERTICAL_POLICY_TYPES: Record<QuoteVertical, string[]> = {
  health: [
    'HEALTH',
    'FAMILY_FLOATER',
    'INDIVIDUAL_HEALTH',
    'SENIOR_CITIZEN',
    'TOP_UP',
    'HEALTH_INDIVIDUAL',
  ],
  term: ['TERM', 'TERM_LIFE'],
  car: ['CAR', 'MOTOR_CAR', 'PRIVATE_CAR', 'MOTOR'],
  two_wheeler: ['TWO_WHEELER', 'BIKE', 'MOTOR_TWO_WHEELER', '2W'],
  travel: ['TRAVEL'],
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const dateOk = (s: string): boolean => {
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const date = isoDate.refine(dateOk, 'Not a valid calendar date');
const pincode = z.string().regex(/^[1-9][0-9]{5}$/, 'Enter a valid 6-digit pincode');
const paise = (min: number, max: number) => z.number().int().min(min).max(max);
const gender = z.enum(['M', 'F', 'O']);
const text = (max = 60) => z.string().trim().min(1).max(max);

export const PRE_EXISTING = [
  'diabetes',
  'hypertension',
  'heart_disease',
  'asthma',
  'thyroid',
  'cancer',
  'kidney_disease',
  'other',
] as const;

export const healthSchema = z
  .object({
    members: z
      .array(
        z
          .object({
            relation: z.enum(['self', 'spouse', 'son', 'daughter', 'father', 'mother']),
            age: z.number().int().min(0).max(99),
            gender,
            preExisting: z.array(z.enum(PRE_EXISTING)).max(PRE_EXISTING.length).default([]),
          })
          .strict(),
      )
      .min(1)
      .max(8),
    pincode,
    sumInsuredMinor: paise(100_000_00, 5_00_00_000_00),
    policyStructure: z.enum(['individual', 'floater']).default('floater'),
    annualIncomeMinor: paise(0, 100_00_00_000_00).optional(),
    tobacco: z.boolean().optional(),
    annualPremiumBudgetMinor: paise(0, 10_00_00_000_00).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const rels = v.members.map((m) => m.relation);
    for (const r of ['self', 'spouse', 'father', 'mother'] as const)
      if (rels.filter((x) => x === r).length > 1)
        ctx.addIssue({ code: 'custom', message: `Only one "${r}" is allowed`, path: ['members'] });
    if (!v.members.some((m) => m.age >= 18))
      ctx.addIssue({
        code: 'custom',
        message: 'At least one adult (18+) is required on a policy',
        path: ['members'],
      });
  });

export const termSchema = z
  .object({
    dob: date,
    gender,
    smoker: z.boolean(),
    annualIncomeMinor: paise(1_00_000_00, 500_00_00_000_00),
    education: z.enum(['below_graduate', 'graduate', 'postgraduate', 'doctorate']),
    occupation: z.enum(['salaried', 'self_employed', 'business', 'professional', 'other']),
    coverMinor: paise(25_00_000_00, 100_00_00_000_00),
    termYears: z.number().int().min(5).max(60),
    paymentType: z.enum(['regular', 'limited', 'single']),
    pincode: pincode.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const age = ageOn(v.dob, new Date());
    if (age < 18 || age > 65)
      ctx.addIssue({
        code: 'custom',
        message: 'Term cover is available between ages 18 and 65',
        path: ['dob'],
      });
  });

/** Indian registration mark: KA01AB1234, DL1CAB1234, MH12DE1433 or Bharat series 22BH1234AA. */
export const REG_NO = /^(?:[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$/;
export const normaliseRegNo = (s: string): string => s.replace(/[\s-]/g, '').toUpperCase();

export const MOTOR_ADDONS = [
  'zero_dep',
  'engine_protect',
  'return_to_invoice',
  'consumables',
  'roadside_assistance',
  'key_replacement',
  'ncb_protect',
  'passenger_cover',
] as const;

const motorSchema = z
  .object({
    registrationNumber: z
      .string()
      .transform(normaliseRegNo)
      .pipe(z.string().regex(REG_NO, 'Enter a valid registration number, e.g. KA01AB1234')),
    make: text(),
    model: text(),
    variant: text(80),
    registrationYear: z.number().int().min(1995).max(new Date().getUTCFullYear()),
    city: text(80),
    planType: z.enum(['comprehensive', 'third_party', 'own_damage']).default('comprehensive'),
    previousPolicy: z
      .object({
        insurer: text(80).optional(),
        ncbPercent: z.union([
          z.literal(0),
          z.literal(20),
          z.literal(25),
          z.literal(35),
          z.literal(45),
          z.literal(50),
        ]),
        expiryDate: date,
        claimLastYear: z.boolean(),
      })
      .strict()
      .nullable()
      .default(null),
    idv: z
      .object({
        mode: z.enum(['recommended', 'lowest', 'highest', 'custom']),
        customMinor: paise(10_000_00, 5_00_00_000_00).optional(),
      })
      .strict()
      .default({ mode: 'recommended' }),
    addOns: z.array(z.enum(MOTOR_ADDONS)).max(MOTOR_ADDONS.length).default([]),
    ownerDriverPa: z.boolean().default(true),
    ownershipTransfer: z.boolean().default(false),
    pincode: pincode.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.idv.mode === 'custom' && v.idv.customMinor === undefined)
      ctx.addIssue({ code: 'custom', message: 'Enter your IDV', path: ['idv', 'customMinor'] });
  });
export const carSchema = motorSchema;
export const twoWheelerSchema = motorSchema;

export const TRAVEL_ACTIVITIES = [
  'adventure_sports',
  'winter_sports',
  'scuba_diving',
  'trekking',
] as const;

export const travelSchema = z
  .object({
    destinations: z.array(text(60)).min(1).max(6),
    startDate: date,
    endDate: date,
    travellers: z
      .array(z.object({ age: z.number().int().min(0).max(99) }).strict())
      .min(1)
      .max(10),
    tripType: z.enum(['single', 'annual_multi']),
    medicalCoverUsd: z.union([
      z.literal(50_000),
      z.literal(100_000),
      z.literal(250_000),
      z.literal(500_000),
    ]),
    activities: z.array(z.enum(TRAVEL_ACTIVITIES)).max(TRAVEL_ACTIVITIES.length).default([]),
  })
  .strict()
  .superRefine((v, ctx) => {
    const days = (Date.parse(v.endDate) - Date.parse(v.startDate)) / 86_400_000 + 1;
    if (days < 1)
      ctx.addIssue({
        code: 'custom',
        message: 'Return date must be on or after the start date',
        path: ['endDate'],
      });
    if (days > 365)
      ctx.addIssue({
        code: 'custom',
        message: 'A trip can be at most 365 days',
        path: ['endDate'],
      });
    if (Date.parse(v.startDate) < Date.parse(new Date().toISOString().slice(0, 10)))
      ctx.addIssue({
        code: 'custom',
        message: 'Start date cannot be in the past',
        path: ['startDate'],
      });
  });

export const SCHEMAS = {
  health: healthSchema,
  term: termSchema,
  car: carSchema,
  two_wheeler: twoWheelerSchema,
  travel: travelSchema,
} as const;

export type HealthInputs = z.infer<typeof healthSchema>;
export type TermInputs = z.infer<typeof termSchema>;
export type MotorInputs = z.infer<typeof motorSchema>;
export type TravelInputs = z.infer<typeof travelSchema>;
export type QuoteInputs = HealthInputs | TermInputs | MotorInputs | TravelInputs;

export function ageOn(dob: string, on: Date): number {
  const d = new Date(`${dob}T00:00:00Z`);
  let age = on.getUTCFullYear() - d.getUTCFullYear();
  const m = on.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && on.getUTCDate() < d.getUTCDate())) age--;
  return age;
}

/** Returns validated inputs or a list of human-readable problems (path: message). */
export function parseQuoteInputs(
  vertical: QuoteVertical,
  raw: unknown,
): { ok: true; value: QuoteInputs } | { ok: false; errors: string[] } {
  const r = SCHEMAS[vertical].safeParse(raw);
  if (r.success) return { ok: true, value: r.data as QuoteInputs };
  return {
    ok: false,
    errors: r.error.issues.map((i) =>
      i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message,
    ),
  };
}

export const isQuoteVertical = (v: string): v is QuoteVertical =>
  (QUOTE_VERTICALS as readonly string[]).includes(v);

/** Coarse, non-identifying bands persisted next to the encrypted inputs (analytics without PII). */
export function deriveBands(
  vertical: QuoteVertical,
  v: QuoteInputs,
): { ageBand: string | null; coverBand: string | null; cityTier: string | null } {
  const band = (age: number): string =>
    age < 18
      ? '0-17'
      : age < 30
        ? '18-29'
        : age < 40
          ? '30-39'
          : age < 50
            ? '40-49'
            : age < 60
              ? '50-59'
              : '60+';
  const cover = (minor: number | undefined): string | null => {
    if (minor === undefined) return null;
    const lakh = minor / 100 / 100_000;
    return lakh < 5
      ? '<5L'
      : lakh < 10
        ? '5-10L'
        : lakh < 25
          ? '10-25L'
          : lakh < 50
            ? '25-50L'
            : lakh < 100
              ? '50L-1Cr'
              : '1Cr+';
  };
  if (vertical === 'health') {
    const h = v as HealthInputs;
    return {
      ageBand: band(Math.max(...h.members.map((m) => m.age))),
      coverBand: cover(h.sumInsuredMinor),
      cityTier: pincodeTier(h.pincode),
    };
  }
  if (vertical === 'term') {
    const t = v as TermInputs;
    return {
      ageBand: band(ageOn(t.dob, new Date())),
      coverBand: cover(t.coverMinor),
      cityTier: t.pincode ? pincodeTier(t.pincode) : null,
    };
  }
  if (vertical === 'travel') {
    const t = v as TravelInputs;
    return {
      ageBand: band(Math.max(...t.travellers.map((x) => x.age))),
      coverBand: `USD ${t.medicalCoverUsd}`,
      cityTier: null,
    };
  }
  const m = v as MotorInputs;
  return {
    ageBand: null,
    coverBand: m.idv.mode,
    cityTier: m.pincode ? pincodeTier(m.pincode) : null,
  };
}

/** Pincode prefix -> coarse metro/non-metro tier (first digits of metro postal circles). Deliberately rough. */
export function pincodeTier(pin: string): 'T1' | 'T2' {
  return ['110', '400', '560', '600', '700', '500', '411', '380'].some((p) => pin.startsWith(p))
    ? 'T1'
    : 'T2';
}
