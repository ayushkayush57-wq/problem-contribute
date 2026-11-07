import { z } from 'zod';
import { CityTier } from './rule.schema';

/** Applicant inputs accepted by POST /eligibility. PAN, Aadhaar and phone are deliberately NOT part of this document. */
const paise = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const monthsN = z.number().int().min(0).max(1200);
const flag = z.string().regex(/^[A-Z][A-Z0-9_]{1,39}$/);

export const profileSchema = z.strictObject({
  categoryKey: z.string().regex(/^[a-z][a-z0-9_]{1,50}$/),
  /** requested loan amount, paise */
  amountMinor: paise.min(1).optional(),
  tenureMonths: z.number().int().min(1).max(480).optional(),
  purpose: z.string().trim().max(60).optional(),
  name: z.string().trim().min(2).max(100).optional(),
  /** YYYY-MM-DD */
  dob: z.iso.date(),
  gender: z.enum(['MALE', 'FEMALE', 'OTHER']).optional(),
  pincode: z.string().regex(/^[1-9]\d{5}$/, 'pincode must be 6 digits'),
  city: z.string().trim().min(2).max(80).optional(),
  employmentType: z.enum(['SALARIED', 'SELF_EMPLOYED_PROFESSIONAL', 'SELF_EMPLOYED_BUSINESS']),
  employerName: z.string().trim().max(100).optional(),
  employerCategory: z.string().trim().max(40).optional(),
  netMonthlyIncomeMinor: paise.optional(),
  annualTurnoverMinor: paise.optional(),
  annualNetProfitMinor: paise.optional(),
  workExperienceMonths: monthsN.optional(),
  businessVintageMonths: monthsN.optional(),
  existingEmiMinor: paise.default(0),
  coApplicantMonthlyIncomeMinor: paise.optional(),
  residenceType: z.enum(['OWNED', 'RENTED', 'COMPANY_PROVIDED', 'PARENTAL']).optional(),
  /** optional self-declared score; a bureau-verified score comes from the credit module through a separate, consented path */
  creditScore: z.number().int().min(300).max(900).optional(),
  propertyValueMinor: paise.optional(),
  propertyType: z.string().trim().max(40).optional(),
  collateralValueMinor: paise.optional(),
  vehiclePriceMinor: paise.optional(),
  downPaymentMinor: paise.optional(),
  segmentFlags: z.array(flag).max(10).optional(),
  // balance transfer
  currentOutstandingMinor: paise.optional(),
  currentRateBps: z.number().int().min(0).max(5000).optional(),
  remainingTenureMonths: monthsN.optional(),
  // education
  country: z.string().trim().max(60).optional(),
  courseFeeMinor: paise.optional(),
  /**
   * Category specific answers that do not affect the engine (vehicle model, institute, GST registered, ...). Stored
   * encrypted with the request and carried into the application draft so the customer is never asked twice.
   */
  details: z
    .record(
      z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
      z.union([z.string().trim().max(120), z.number(), z.boolean()]),
    )
    .refine((o) => Object.keys(o).length <= 25, 'at most 25 detail fields')
    .optional(),
});
export type Profile = z.infer<typeof profileSchema>;

/** Score bands; the lower bound is what band comparisons use. */
export const SCORE_BANDS = ['300-549', '550-649', '650-699', '700-749', '750-900'] as const;
export function scoreBandOf(score: number): string {
  if (score >= 750) return '750-900';
  if (score >= 700) return '700-749';
  if (score >= 650) return '650-699';
  if (score >= 550) return '550-649';
  return '300-549';
}
const NAMED_BANDS: Record<string, number> = {
  EXCELLENT: 750,
  VERY_GOOD: 720,
  GOOD: 700,
  FAIR: 650,
  AVERAGE: 650,
  POOR: 300,
};
/** Lower bound of a band label such as "700-749", "700+", "GOOD"; undefined when it cannot be understood. */
export function bandFloor(band: string | null | undefined): number | undefined {
  if (!band) return undefined;
  const m = /^\s*(\d{3})/.exec(band);
  if (m) return Number(m[1]);
  return NAMED_BANDS[
    band
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_')
  ];
}

// ───────── geography (heuristic reference data, documented in docs/e4-eligibility.md) ─────────
const T1_PIN3 = new Set([
  '110', // Delhi
  '400', // Mumbai
  '560', // Bengaluru
  '600', // Chennai
  '700', // Kolkata
  '500', // Hyderabad
  '411', // Pune
  '380', // Ahmedabad
]);
const T1_CITIES = new Set([
  'mumbai',
  'delhi',
  'new delhi',
  'bengaluru',
  'bangalore',
  'chennai',
  'kolkata',
  'hyderabad',
  'pune',
  'ahmedabad',
]);
const T2_CITIES = new Set([
  'gurgaon',
  'gurugram',
  'noida',
  'greater noida',
  'ghaziabad',
  'faridabad',
  'thane',
  'navi mumbai',
  'jaipur',
  'lucknow',
  'kanpur',
  'nagpur',
  'indore',
  'bhopal',
  'surat',
  'vadodara',
  'rajkot',
  'chandigarh',
  'mohali',
  'panchkula',
  'coimbatore',
  'kochi',
  'cochin',
  'thiruvananthapuram',
  'kozhikode',
  'visakhapatnam',
  'vijayawada',
  'madurai',
  'mysuru',
  'mysore',
  'mangalore',
  'bhubaneswar',
  'patna',
  'ranchi',
  'raipur',
  'guwahati',
  'dehradun',
  'ludhiana',
  'amritsar',
  'nashik',
  'aurangabad',
  'varanasi',
  'agra',
  'jodhpur',
  'udaipur',
  'jamshedpur',
  'tiruchirappalli',
  'salem',
]);

/**
 * City tier is a lender-side classification that varies by lender; this is a documented approximation:
 * T1 = the ten largest metro areas, T2 = other large cities, T3 = everything else.
 */
export function cityTierOf(pincode: string, city?: string): CityTier {
  if (T1_PIN3.has(pincode.slice(0, 3))) return 'T1';
  const c = (city ?? '').trim().toLowerCase();
  if (T1_CITIES.has(c)) return 'T1';
  if (T2_CITIES.has(c)) return 'T2';
  return 'T3';
}

const STATE_BY_PIN2: Record<string, string> = {
  '11': 'DELHI',
  '12': 'HARYANA',
  '13': 'HARYANA',
  '14': 'PUNJAB',
  '15': 'PUNJAB',
  '17': 'HIMACHAL_PRADESH',
  '30': 'RAJASTHAN',
  '31': 'RAJASTHAN',
  '32': 'RAJASTHAN',
  '33': 'RAJASTHAN',
  '34': 'RAJASTHAN',
  '36': 'GUJARAT',
  '37': 'GUJARAT',
  '38': 'GUJARAT',
  '39': 'GUJARAT',
  '40': 'MAHARASHTRA',
  '41': 'MAHARASHTRA',
  '42': 'MAHARASHTRA',
  '43': 'MAHARASHTRA',
  '44': 'MAHARASHTRA',
  '45': 'MADHYA_PRADESH',
  '46': 'MADHYA_PRADESH',
  '47': 'MADHYA_PRADESH',
  '48': 'MADHYA_PRADESH',
  '49': 'CHHATTISGARH',
  '56': 'KARNATAKA',
  '57': 'KARNATAKA',
  '58': 'KARNATAKA',
  '59': 'KARNATAKA',
  '60': 'TAMIL_NADU',
  '61': 'TAMIL_NADU',
  '62': 'TAMIL_NADU',
  '63': 'TAMIL_NADU',
  '64': 'TAMIL_NADU',
  '67': 'KERALA',
  '68': 'KERALA',
  '69': 'KERALA',
  '70': 'WEST_BENGAL',
  '71': 'WEST_BENGAL',
  '72': 'WEST_BENGAL',
  '73': 'WEST_BENGAL',
  '74': 'WEST_BENGAL',
  '75': 'ODISHA',
  '76': 'ODISHA',
  '77': 'ODISHA',
  '78': 'ASSAM',
};
/** Coarse state from the first two pincode digits; undefined where a postal circle spans several states. */
export function stateOfPincode(pincode: string): string | undefined {
  return STATE_BY_PIN2[pincode.slice(0, 2)];
}

// ───────── derived values ─────────
export interface Derived {
  ageYears: number;
  ageMonths: number;
  cityTier: CityTier;
  state: string | undefined;
  /** monthly income used for obligations maths (net monthly income + co-applicant), paise; undefined when unknown */
  monthlyIncomeMinor: number | undefined;
  /** income used for the single applicant's minimum-income checks */
  applicantMonthlyIncomeMinor: number | undefined;
  scoreBand: string | undefined;
  /** loan to value (bps) of the REQUESTED amount against the property value, when both are known */
  requestedLtvBps: number | undefined;
  segmentFlags: string[];
}

export function ageInMonths(dob: string, now: Date): number {
  const [y, m, d] = dob.split('-').map(Number) as [number, number, number];
  let months = (now.getUTCFullYear() - y) * 12 + (now.getUTCMonth() + 1 - m);
  if (now.getUTCDate() < d) months -= 1;
  return months;
}

export function derive(p: Profile, now: Date): Derived {
  const ageMonths = ageInMonths(p.dob, now);
  const applicant =
    p.employmentType === 'SALARIED'
      ? p.netMonthlyIncomeMinor
      : (p.netMonthlyIncomeMinor ??
        (p.annualNetProfitMinor !== undefined
          ? Math.floor(p.annualNetProfitMinor / 12)
          : undefined));
  const monthly =
    applicant === undefined && p.coApplicantMonthlyIncomeMinor === undefined
      ? undefined
      : (applicant ?? 0) + (p.coApplicantMonthlyIncomeMinor ?? 0);
  const requested = requestedAmount(p);
  return {
    ageYears: Math.floor(ageMonths / 12),
    ageMonths,
    cityTier: cityTierOf(p.pincode, p.city),
    state: stateOfPincode(p.pincode),
    monthlyIncomeMinor: monthly,
    applicantMonthlyIncomeMinor: applicant,
    scoreBand: p.creditScore !== undefined ? scoreBandOf(p.creditScore) : undefined,
    requestedLtvBps:
      requested !== undefined && p.propertyValueMinor
        ? Math.floor((requested * 10_000) / p.propertyValueMinor)
        : undefined,
    segmentFlags: [
      ...(p.segmentFlags ?? []),
      ...(p.gender === 'FEMALE' ? ['WOMEN'] : []),
      ...(p.employerCategory === 'GOVT' || p.employerCategory === 'PSU' ? ['GOVT_EMPLOYEE'] : []),
    ],
  };
}

/** Requested amount; for vehicle loans it is the price less the down payment when no amount was typed. */
export function requestedAmount(p: Profile): number | undefined {
  if (p.amountMinor !== undefined) return p.amountMinor;
  if (p.vehiclePriceMinor !== undefined)
    return Math.max(0, p.vehiclePriceMinor - (p.downPaymentMinor ?? 0)) || undefined;
  return undefined;
}

export type IncomeBand = 'LT_25K' | '25K_50K' | '50K_1L' | '1L_2L' | 'GT_2L' | 'UNKNOWN';
export function incomeBandOf(monthlyMinor: number | undefined): IncomeBand {
  if (monthlyMinor === undefined) return 'UNKNOWN';
  const r = monthlyMinor / 100;
  if (r < 25_000) return 'LT_25K';
  if (r < 50_000) return '25K_50K';
  if (r < 100_000) return '50K_1L';
  if (r < 200_000) return '1L_2L';
  return 'GT_2L';
}
export function ageBandOf(years: number): string {
  if (years < 25) return '18-24';
  if (years < 35) return '25-34';
  if (years < 45) return '35-44';
  if (years < 55) return '45-54';
  return '55+';
}
