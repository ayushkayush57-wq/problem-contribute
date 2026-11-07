import { BadRequestException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { FeeDto, InsuranceDetailsDto, LoanDetailsDto, RateSlabDto, RiderDto } from './products.dto';

type Dict = Record<string, unknown>;
const big = (n: unknown): bigint | null =>
  n === undefined || n === null ? null : BigInt(n as number);

const LOAN_BIG = ['minAmountMinor', 'maxAmountMinor', 'minMonthlyIncomeMinor', 'minTurnoverMinor'];
const LOAN_ARR = ['employmentTypes', 'supportedCities', 'employerCategories', 'segmentFlags'];
const LOAN_SCALAR = [
  'minRateBps',
  'maxRateBps',
  'aprBps',
  'minTenureMonths',
  'maxTenureMonths',
  'processingFeeBpsMin',
  'processingFeeBpsMax',
  'otherCharges',
  'minAge',
  'maxAge',
  'repaymentFrequency',
  'prepaymentTerms',
  'foreclosureTerms',
  'eligibilityNotes',
  'rateType',
  'benchmark',
  'spreadBps',
  'aprMinBps',
  'aprMaxBps',
  'minAgeAtMaturity',
  'maxAgeAtMaturity',
  'minWorkExperienceMonths',
  'minBusinessVintageMonths',
  'minCreditScore',
  'minScoreBand',
  'instant',
  'preApprovedAvailable',
  'digitalProcess',
  'expectedTatHours',
  'disbursalHours',
  'maxLtvBps',
  'prepaymentPolicy',
  'foreclosureChargeBps',
  'partPaymentRules',
  'moratoriumMonths',
  'topUpAvailable',
  'balanceTransferEligible',
  'kfsUrl',
  'sampleAgreementUrl',
];
const INS_BIG = [
  'minCoverMinor',
  'maxCoverMinor',
  'deductibleMinor',
  'idvMinMinor',
  'idvMaxMinor',
  'premiumFromMinor',
];
const INS_ARR = ['premiumFrequencies', 'exclusions', 'payoutOptions', 'geography'];
const INS_SCALAR = [
  'minEntryAge',
  'maxEntryAge',
  'minTermYears',
  'maxTermYears',
  'premiumNote',
  'waitingPeriodDays',
  'copayPercent',
  'roomRentLimit',
  'claimProcess',
  'renewalTerms',
  'uin',
  'claimSettlementRatioBps',
  'csrYear',
  'csrSource',
  'incurredClaimRatioBps',
  'solvencyRatioBps',
  'networkHospitalCount',
  'networkGarageCount',
  'roomRentLimitText',
  'ncbBps',
  'noClaimBonusBps',
  'restorationBenefit',
  'preHospDays',
  'postHospDays',
  'dayCareCount',
  'ayushCovered',
  'opdCovered',
  'maternityCovered',
  'lifelongRenewal',
  'freeLookDays',
  'minPolicyTermYears',
  'smokerDifferentiated',
  'tripType',
  'zeroDepAvailable',
  'premiumSource',
  'premiumAsOf',
  'brochureUrl',
  'policyWordingUrl',
];

/** Full replacement mapping: omitted optional fields become null/empty (the edit form always sends the whole object). */
export function loanData(
  d: LoanDetailsDto,
  categoryDetails: Dict,
): Prisma.LoanProductDetailsCreateWithoutProductInput {
  const src = d as unknown as Dict;
  const out: Dict = { loanType: d.loanType };
  for (const k of LOAN_SCALAR) out[k] = src[k] ?? null;
  for (const k of LOAN_BIG) out[k] = big(src[k]);
  for (const k of LOAN_ARR) out[k] = src[k] ?? [];
  out.extra = (d.extra ?? {}) as Prisma.InputJsonValue;
  out.categoryDetails = categoryDetails as Prisma.InputJsonValue;
  return out as unknown as Prisma.LoanProductDetailsCreateWithoutProductInput;
}

export function insData(
  d: InsuranceDetailsDto,
  categoryDetails: Dict,
): Prisma.InsuranceProductDetailsCreateWithoutProductInput {
  const src = d as unknown as Dict;
  const out: Dict = { policyType: d.policyType };
  for (const k of INS_SCALAR) out[k] = src[k] ?? null;
  for (const k of INS_BIG) out[k] = big(src[k]);
  for (const k of INS_ARR) out[k] = src[k] ?? [];
  out.premiumPaymentTerms = d.premiumPaymentTerms ?? [];
  out.addOns = (d.addOns ?? []) as Prisma.InputJsonValue;
  out.extra = (d.extra ?? {}) as Prisma.InputJsonValue;
  out.categoryDetails = categoryDetails as Prisma.InputJsonValue;
  return out as unknown as Prisma.InsuranceProductDetailsCreateWithoutProductInput;
}

export function feeRows(productId: string, fees: FeeDto[]): Prisma.LoanProductFeeCreateManyInput[] {
  return fees.map((f, i) => ({
    productId,
    kind: f.kind,
    label: f.label,
    flatMinor: big(f.flatMinor),
    percentBps: f.percentBps ?? null,
    minMinor: big(f.minMinor),
    maxMinor: big(f.maxMinor),
    gstApplicable: f.gstApplicable ?? true,
    appliesWhen: f.appliesWhen ?? null,
    platformFee: f.platformFee ?? false,
    sortOrder: f.sortOrder ?? i,
  }));
}

export function riderRows(
  productId: string,
  riders: RiderDto[],
): Prisma.InsuranceRiderCreateManyInput[] {
  return riders.map((r, i) => ({
    productId,
    key: r.key,
    label: r.label,
    description: r.description ?? null,
    optional: r.optional ?? true,
    premiumNote: r.premiumNote ?? null,
    sortOrder: r.sortOrder ?? i,
  }));
}

export function slabRows(
  productId: string,
  version: number,
  slabs: RateSlabDto[],
  actor: string,
): Prisma.LoanRateSlabCreateManyInput[] {
  return slabs.map((s) => ({
    productId,
    version,
    status: 'DRAFT' as const,
    effectiveFrom: s.effectiveFrom,
    effectiveTo: s.effectiveTo ?? null,
    minScore: s.minScore ?? null,
    maxScore: s.maxScore ?? null,
    minIncomeMinor: big(s.minIncomeMinor),
    employerCategory: s.employerCategory ?? null,
    minLtvBps: s.minLtvBps ?? null,
    maxLtvBps: s.maxLtvBps ?? null,
    minAmountMinor: big(s.minAmountMinor),
    maxAmountMinor: big(s.maxAmountMinor),
    minTenureMonths: s.minTenureMonths ?? null,
    maxTenureMonths: s.maxTenureMonths ?? null,
    rateBps: s.rateBps,
    feeBps: s.feeBps ?? null,
    createdBy: actor,
  }));
}

const pair = (
  problems: string[],
  lo: number | undefined | null,
  hi: number | undefined | null,
  msg: string,
) => {
  if (typeof lo === 'number' && typeof hi === 'number' && lo > hi) problems.push(msg);
};

/** Cross-field checks that the DB also enforces, reported as readable 400s instead of constraint errors. */
export function assertRanges(input: {
  loan?: LoanDetailsDto;
  insurance?: InsuranceDetailsDto;
  fees?: FeeDto[];
  rateSlabs?: RateSlabDto[];
  riders?: RiderDto[];
}): void {
  const p: string[] = [];
  const l = input.loan;
  if (l) {
    pair(p, l.minAmountMinor, l.maxAmountMinor, 'loan: minAmountMinor must be <= maxAmountMinor');
    pair(p, l.minRateBps, l.maxRateBps, 'loan: minRateBps must be <= maxRateBps');
    pair(p, l.aprMinBps, l.aprMaxBps, 'loan: aprMinBps must be <= aprMaxBps');
    pair(
      p,
      l.minTenureMonths,
      l.maxTenureMonths,
      'loan: minTenureMonths must be <= maxTenureMonths',
    );
    pair(p, l.minAge, l.maxAge, 'loan: minAge must be <= maxAge');
    pair(
      p,
      l.minAgeAtMaturity,
      l.maxAgeAtMaturity,
      'loan: minAgeAtMaturity must be <= maxAgeAtMaturity',
    );
    pair(
      p,
      l.processingFeeBpsMin,
      l.processingFeeBpsMax,
      'loan: processingFeeBpsMin must be <= processingFeeBpsMax',
    );
  }
  const i = input.insurance;
  if (i) {
    pair(p, i.minCoverMinor, i.maxCoverMinor, 'insurance: minCoverMinor must be <= maxCoverMinor');
    pair(p, i.minEntryAge, i.maxEntryAge, 'insurance: minEntryAge must be <= maxEntryAge');
    pair(p, i.minTermYears, i.maxTermYears, 'insurance: minTermYears must be <= maxTermYears');
    pair(p, i.idvMinMinor, i.idvMaxMinor, 'insurance: idvMinMinor must be <= idvMaxMinor');
    if (i.claimSettlementRatioBps !== undefined && (!i.csrSource || !i.csrYear))
      p.push('insurance: a claim settlement ratio needs both csrYear and csrSource');
    if (i.premiumFromMinor !== undefined && (!i.premiumSource || !i.premiumAsOf))
      p.push('insurance: an indicative premium needs premiumSource and premiumAsOf');
  }
  (input.fees ?? []).forEach((f, n) => {
    if (f.flatMinor === undefined && f.percentBps === undefined)
      p.push(
        `fees[${n}] (${f.label}): give a flatMinor or a percentBps (use flatMinor 0 for "nil")`,
      );
    pair(p, f.minMinor, f.maxMinor, `fees[${n}] (${f.label}): minMinor must be <= maxMinor`);
  });
  (input.rateSlabs ?? []).forEach((s, n) => {
    const w = `rateSlabs[${n}]`;
    if (s.effectiveTo && s.effectiveTo.getTime() <= s.effectiveFrom.getTime())
      p.push(`${w}: effectiveTo must be after effectiveFrom`);
    pair(p, s.minScore, s.maxScore, `${w}: minScore must be <= maxScore`);
    pair(p, s.minLtvBps, s.maxLtvBps, `${w}: minLtvBps must be <= maxLtvBps`);
    pair(p, s.minAmountMinor, s.maxAmountMinor, `${w}: minAmountMinor must be <= maxAmountMinor`);
    pair(
      p,
      s.minTenureMonths,
      s.maxTenureMonths,
      `${w}: minTenureMonths must be <= maxTenureMonths`,
    );
  });
  const keys = (input.riders ?? []).map((r) => r.key);
  if (new Set(keys).size !== keys.length) p.push('riders: keys must be unique');
  if (p.length) throw new BadRequestException({ message: 'Invalid product data', problems: p });
}
