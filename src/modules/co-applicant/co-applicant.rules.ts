/** Pure rules for co-applicants (unit tested). */
export const CO_APPLICANT_RELATIONS = [
  'SPOUSE',
  'PARENT',
  'CHILD',
  'SIBLING',
  'PARTNER',
  'OTHER',
  'GUARANTOR',
] as const;
export type CoApplicantRelation = (typeof CO_APPLICANT_RELATIONS)[number];

export const INCOME_BANDS = ['LT_25K', '25K_50K', '50K_1L', '1L_2L', 'GT_2L'] as const;
export type CoIncomeBand = (typeof INCOME_BANDS)[number];

export const MAX_ACTIVE_CO_APPLICANTS = 3;
export const INVITE_TTL_DAYS = 7;

/** Statuses in which a co-applicant has given their own consent, so their income may be used. */
export const CONSENTED_STATUSES = ['CONSENTED', 'KYC_PENDING', 'KYC_DONE'] as const;

/**
 * Conservative monthly income (paise) for a band: the LOWER bound of the band, never the midpoint, so the eligibility
 * result can only be cautious. LT_25K counts as nothing.
 */
const BAND_FLOOR_RUPEES: Record<CoIncomeBand, number> = {
  LT_25K: 0,
  '25K_50K': 25_000,
  '50K_1L': 50_000,
  '1L_2L': 100_000,
  GT_2L: 200_000,
};
export function bandFloorMinor(band: string | null | undefined): number {
  if (!band || !(band in BAND_FLOOR_RUPEES)) return 0;
  return BAND_FLOOR_RUPEES[band as CoIncomeBand] * 100;
}

/** Sum of the floors of the consented co-applicants' bands, or null when nothing counts. */
export function combinedCoApplicantIncomeMinor(
  rows: { status: string; incomeBand: string | null }[],
): number | null {
  const total = rows
    .filter((r) => (CONSENTED_STATUSES as readonly string[]).includes(r.status))
    .reduce((s, r) => s + bandFloorMinor(r.incomeBand), 0);
  return total > 0 ? total : null;
}

/** Status of an invite given the row state and time. */
export function inviteUsable(
  row: { status: string; inviteExpiresAt: Date | null },
  now: Date,
): boolean {
  return row.status === 'INVITED' && !!row.inviteExpiresAt && row.inviteExpiresAt > now;
}
