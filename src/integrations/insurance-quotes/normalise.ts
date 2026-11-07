import type { CanonicalFeatures, QuoteVertical } from './types';

/** The slice of catalogue data normalisation reads (InsuranceProductDetails + riders + insurer stats). */
export interface CatalogueFacts {
  details: {
    policyType: string;
    uin: string | null;
    claimSettlementRatioBps: number | null;
    csrYear: number | null;
    csrSource: string | null;
    networkHospitalCount: number | null;
    networkGarageCount: number | null;
    roomRentLimitText: string | null;
    roomRentLimit: string | null;
    copayPercent: number | null;
    waitingPeriodDays: number | null;
    preHospDays: number | null;
    postHospDays: number | null;
    dayCareCount: number | null;
    restorationBenefit: boolean | null;
    noClaimBonusBps: number | null;
    ncbBps: number | null;
    ayushCovered: boolean | null;
    opdCovered: boolean | null;
    maternityCovered: boolean | null;
    lifelongRenewal: boolean | null;
    freeLookDays: number | null;
    zeroDepAvailable: boolean | null;
    smokerDifferentiated: boolean | null;
    payoutOptions: string[];
    tripType: string | null;
    geography: string[];
    claimProcess: string | null;
    exclusions: string[];
    brochureUrl: string | null;
    policyWordingUrl: string | null;
  };
  riders: { key: string; label: string; optional: boolean }[];
  /** Latest verified insurer-level stats, used only when the product has no CSR of its own. */
  insurerStats: { year: number; csrIndividualBps: number | null; source: string } | null;
}

/** Which canonical keys matter per vertical; others are not flagged "not supplied" because they do not apply. */
const RELEVANT: Record<QuoteVertical, (keyof CanonicalFeatures)[]> = {
  health: [
    'csr',
    'networkHospitals',
    'roomRent',
    'copayPercent',
    'waitingPeriodDays',
    'preHospDays',
    'postHospDays',
    'dayCareCount',
    'restorationBenefit',
    'noClaimBonusBps',
    'ayushCovered',
    'opdCovered',
    'maternityCovered',
    'lifelongRenewal',
    'freeLookDays',
  ],
  term: ['csr', 'freeLookDays', 'smokerDifferentiated', 'payoutOptions'],
  car: ['csr', 'networkGarages', 'ncbBps', 'zeroDepAvailable', 'freeLookDays'],
  two_wheeler: ['csr', 'networkGarages', 'ncbBps', 'zeroDepAvailable', 'freeLookDays'],
  travel: ['csr', 'tripType', 'geography'],
};

/**
 * Builds the canonical feature set. Nothing is guessed: any field the catalogue (or the insurer's own response)
 * did not supply stays `null` and is listed in `notSupplied` so the UI renders "Not supplied".
 * `insurerFeatures` (from the live response) win over the catalogue because they are the quoted fact.
 */
export function normaliseFeatures(
  vertical: QuoteVertical,
  base: { planName: string; insurerName: string },
  facts: CatalogueFacts | null,
  insurerFeatures: Record<string, unknown> = {},
): CanonicalFeatures {
  const d = facts?.details;
  const pick = <T>(
    key: string,
    fromCatalogue: T | null | undefined,
    guard: (v: unknown) => v is T,
  ): T | null => {
    const live = insurerFeatures[key];
    if (guard(live)) return live;
    return fromCatalogue ?? null;
  };
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const bool = (v: unknown): v is boolean => typeof v === 'boolean';
  const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
  const strs = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((x) => typeof x === 'string');

  const csrBps = d?.claimSettlementRatioBps ?? facts?.insurerStats?.csrIndividualBps ?? null;
  const csr: CanonicalFeatures['csr'] =
    csrBps === null
      ? null
      : d?.claimSettlementRatioBps != null
        ? { bps: csrBps, year: d.csrYear, source: d.csrSource }
        : {
            bps: csrBps,
            year: facts?.insurerStats?.year ?? null,
            source: facts?.insurerStats?.source ?? null,
          };

  const networkHospitals = pick('networkHospitals', d?.networkHospitalCount, num);
  const networkGarages = pick('networkGarages', d?.networkGarageCount, num);
  const cashlessLive = insurerFeatures.cashless;
  const f: CanonicalFeatures = {
    planName: base.planName,
    insurerName: base.insurerName,
    uin: d?.uin ?? null,
    policyType: d?.policyType ?? null,
    csr,
    networkHospitals,
    networkGarages,
    cashless: bool(cashlessLive)
      ? cashlessLive
      : vertical === 'health'
        ? networkHospitals === null
          ? null
          : networkHospitals > 0
        : vertical === 'car' || vertical === 'two_wheeler'
          ? networkGarages === null
            ? null
            : networkGarages > 0
          : null,
    roomRent: pick('roomRent', d?.roomRentLimitText ?? d?.roomRentLimit, str),
    copayPercent: pick('copayPercent', d?.copayPercent, num),
    waitingPeriodDays: pick('waitingPeriodDays', d?.waitingPeriodDays, num),
    preHospDays: pick('preHospDays', d?.preHospDays, num),
    postHospDays: pick('postHospDays', d?.postHospDays, num),
    dayCareCount: pick('dayCareCount', d?.dayCareCount, num),
    restorationBenefit: pick('restorationBenefit', d?.restorationBenefit, bool),
    noClaimBonusBps: pick('noClaimBonusBps', d?.noClaimBonusBps, num),
    ncbBps: pick('ncbBps', d?.ncbBps, num),
    ayushCovered: pick('ayushCovered', d?.ayushCovered, bool),
    opdCovered: pick('opdCovered', d?.opdCovered, bool),
    maternityCovered: pick('maternityCovered', d?.maternityCovered, bool),
    lifelongRenewal: pick('lifelongRenewal', d?.lifelongRenewal, bool),
    freeLookDays: pick('freeLookDays', d?.freeLookDays, num),
    zeroDepAvailable: pick('zeroDepAvailable', d?.zeroDepAvailable, bool),
    smokerDifferentiated: pick('smokerDifferentiated', d?.smokerDifferentiated, bool),
    payoutOptions: pick(
      'payoutOptions',
      d && d.payoutOptions.length ? d.payoutOptions : null,
      strs,
    ),
    tripType: pick('tripType', d?.tripType, str),
    geography: pick('geography', d && d.geography.length ? d.geography : null, strs),
    claimProcess: d?.claimProcess ?? null,
    riders: facts?.riders ?? [],
    exclusions: d?.exclusions ?? [],
    brochureUrl: d?.brochureUrl ?? null,
    policyWordingUrl: d?.policyWordingUrl ?? null,
    notSupplied: [],
    highlights: [],
  };
  f.notSupplied = RELEVANT[vertical].filter((k) => f[k] === null).map(String);
  f.highlights = highlightsOf(vertical, f);
  return f;
}

function highlightsOf(vertical: QuoteVertical, f: CanonicalFeatures): string[] {
  const h: string[] = [];
  if (f.networkHospitals)
    h.push(`${f.networkHospitals.toLocaleString('en-IN')} cashless network hospitals`);
  if (f.networkGarages) h.push(`${f.networkGarages.toLocaleString('en-IN')} cashless garages`);
  if (f.restorationBenefit) h.push('Cover restoration benefit');
  if (f.noClaimBonusBps) h.push(`${f.noClaimBonusBps / 100}% no-claim bonus`);
  if (f.copayPercent === 0) h.push('No co-payment');
  if (f.roomRent) h.push(`Room rent: ${f.roomRent}`);
  if (f.preHospDays && f.postHospDays)
    h.push(`${f.preHospDays}/${f.postHospDays} days pre/post hospitalisation`);
  if (f.lifelongRenewal) h.push('Lifelong renewability');
  if (f.zeroDepAvailable) h.push('Zero depreciation available');
  if (vertical === 'term' && f.payoutOptions?.length)
    h.push(`Payout: ${f.payoutOptions.join(', ').toLowerCase().replace(/_/g, ' ')}`);
  if (f.freeLookDays) h.push(`${f.freeLookDays}-day free look`);
  return h.slice(0, 5);
}
