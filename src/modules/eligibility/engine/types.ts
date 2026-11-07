import { EligibilityRule } from './rule.schema';
import { FeeLike } from './money';

export type Verdict = 'ELIGIBLE' | 'MAYBE' | 'NOT_ELIGIBLE';

/** pass: criterion met. fail: hard no. unknown: needs data we do not have (gives MAYBE). near: close or capped (gives MAYBE). */
export type CheckStatus = 'pass' | 'fail' | 'unknown' | 'near';

export interface Reason {
  code: string;
  message: string;
  passed: boolean;
  status: CheckStatus;
}

export interface PricingSlab {
  id: string;
  minScore: number | null;
  maxScore: number | null;
  minIncomeMinor: number | null;
  employerCategory: string | null;
  minLtvBps: number | null;
  maxLtvBps: number | null;
  minAmountMinor: number | null;
  maxAmountMinor: number | null;
  minTenureMonths: number | null;
  maxTenureMonths: number | null;
  rateBps: number;
  feeBps: number | null;
}

/** Every loan_product_details column the engine reads. All nullable: the catalogue is filled in gradually. */
export interface LoanTerms {
  loanType: string;
  minAmountMinor: number | null;
  maxAmountMinor: number | null;
  minRateBps: number | null;
  maxRateBps: number | null;
  minTenureMonths: number | null;
  maxTenureMonths: number | null;
  processingFeeBpsMin: number | null;
  processingFeeBpsMax: number | null;
  rateType: string | null;
  aprMinBps: number | null;
  aprMaxBps: number | null;
  minAge: number | null;
  maxAge: number | null;
  maxAgeAtMaturity: number | null;
  employmentTypes: string[];
  minMonthlyIncomeMinor: number | null;
  supportedCities: string[];
  minWorkExperienceMonths: number | null;
  minBusinessVintageMonths: number | null;
  minTurnoverMinor: number | null;
  minCreditScore: number | null;
  minScoreBand: string | null;
  employerCategories: string[];
  maxLtvBps: number | null;
  instant: boolean | null;
  preApprovedAvailable: boolean | null;
  digitalProcess: boolean | null;
  expectedTatHours: number | null;
  disbursalHours: number | null;
  prepaymentPolicy: string | null;
  foreclosureChargeBps: number | null;
  segmentFlags: string[];
}

export type RuleSource =
  | { source: 'RULE_VERSION'; ruleVersionId: string; version: number }
  | { source: 'PRODUCT_COLUMNS' };

/** Everything the pure engine needs about one product. Snapshotted with every request so decisions can be replayed. */
export interface ProductInput {
  productId: string;
  slug: string;
  name: string;
  lender: { id: string; name: string };
  rule: EligibilityRule;
  ruleSource: RuleSource;
  loan: LoanTerms | null;
  fees: FeeLike[];
  slabs: PricingSlab[];
  sponsored: boolean;
  dataSource: string | null;
  lastVerifiedAt: string | null;
}

export interface RankWeights {
  fit: number;
  rate: number;
  cost: number;
  speed: number;
  features: number;
}

export const DEFAULT_WEIGHTS: RankWeights = {
  fit: 35,
  rate: 25,
  cost: 20,
  speed: 10,
  features: 10,
};
export const DEFAULT_FOIR_BPS = 5000;

export interface EngineConfig {
  weights: RankWeights;
  defaultFoirBps: number;
  sponsoredSlots: number;
}
