/**
 * Credit bureau port. The core never imports a bureau SDK; it pulls a *canonical* report for a consented identity and
 * stores it encrypted. Money is integer paise (safe in a JS number up to ~9e13 rupees).
 */
export type BureauName = 'CIBIL' | 'EXPERIAN' | 'EQUIFAX' | 'CRIF';

export type AccountType =
  'CREDIT_CARD' | 'PERSONAL_LOAN' | 'HOME_LOAN' | 'AUTO_LOAN' | 'CONSUMER_LOAN' | 'GOLD_LOAN';

export interface CreditAccount {
  /** Stable id within this report (never the real account number). */
  id: string;
  type: AccountType;
  /** Generic lender label; the simulator never uses real lender names. */
  lender: string;
  status: 'ACTIVE' | 'CLOSED';
  openedOn: string; // YYYY-MM-DD
  closedOn?: string;
  sanctionedMinor: number;
  /** Credit limit for revolving accounts (cards). */
  limitMinor?: number;
  balanceMinor: number;
  overdueMinor: number;
  emiMinor?: number;
  /** Current days past due. */
  dpd: number;
  accountMasked: string; // "xxxx1234"
}

export interface CreditEnquiry {
  id: string;
  date: string; // YYYY-MM-DD
  purpose: string;
  lender: string;
  amountMinor?: number;
}

export interface PaymentMonth {
  month: string; // YYYY-MM
  status: 'ON_TIME' | 'LATE_30' | 'LATE_60' | 'LATE_90';
}

export interface CanonicalCreditReport {
  bureau: BureauName;
  /** True for the dev/test simulator. Surfaced in the API and badged in the UI. */
  simulated: boolean;
  generatedAt: string;
  score: number; // 300..900
  accounts: CreditAccount[];
  enquiries: CreditEnquiry[];
  paymentHistory: { onTimePct: number; months: PaymentMonth[] };
  utilisation: { revolvingLimitMinor: number; revolvingBalanceMinor: number; pct: number };
  ageOfCredit: { oldestMonths: number; averageMonths: number };
  dues: { totalOverdueMinor: number; accountsWithDues: number };
}

/** The identity a consenting customer supplied for this pull. PAN is PII: never log it, never persist it in clear. */
export interface CreditPullIdentity {
  name: string;
  /** YYYY-MM-DD */
  dob: string;
  pan: string;
  /** Normalised 10-digit mobile. */
  mobile: string;
}

export interface CreditPullOptions {
  /** How many reports this customer already has. The simulator mixes it in so refreshes drift deterministically. */
  refreshSeq: number;
  /** Always true: Fincaploan only performs soft enquiries. */
  softPull: true;
  idempotencyKey: string;
}

export interface CreditBureauPort {
  readonly provider: string;
  readonly bureau: BureauName;
  readonly isSimulator: boolean;
  pull(identity: CreditPullIdentity, opts: CreditPullOptions): Promise<CanonicalCreditReport>;
}
export const CREDIT_BUREAU_PORT = Symbol('CREDIT_BUREAU_PORT');

export type ScoreBand = 'POOR' | 'FAIR' | 'GOOD' | 'VERY_GOOD' | 'EXCELLENT';

/** Fincaploan display bands (not a bureau classification). */
export const SCORE_BANDS: { band: ScoreBand; min: number; max: number; label: string }[] = [
  { band: 'POOR', min: 300, max: 549, label: 'Needs work' },
  { band: 'FAIR', min: 550, max: 649, label: 'Fair' },
  { band: 'GOOD', min: 650, max: 749, label: 'Good' },
  { band: 'VERY_GOOD', min: 750, max: 799, label: 'Very good' },
  { band: 'EXCELLENT', min: 800, max: 900, label: 'Excellent' },
];

export function bandFor(score: number): ScoreBand {
  const s = Math.min(900, Math.max(300, Math.round(score)));
  return SCORE_BANDS.find((b) => s >= b.min && s <= b.max)!.band;
}
