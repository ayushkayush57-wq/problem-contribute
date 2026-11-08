export type ScoreBand = 'POOR' | 'FAIR' | 'GOOD' | 'VERY_GOOD' | 'EXCELLENT';

export interface ConsentState {
  purpose: string;
  active: boolean;
  grantedAt: string | null;
  declined: boolean;
  bureau: string;
  simulated: boolean;
  text: { version: number; text: string };
}

export interface CreditAccount {
  id: string;
  type: string;
  lender: string;
  status: 'ACTIVE' | 'CLOSED';
  openedOn: string;
  closedOn?: string;
  sanctionedMinor: number;
  limitMinor?: number;
  balanceMinor: number;
  overdueMinor: number;
  emiMinor?: number;
  dpd: number;
  accountMasked: string;
}
export interface FactorView {
  key: string;
  label: string;
  weightPct: number;
  status: 'STRONG' | 'OK' | 'WEAK';
  value: string;
  tip: string;
}
export interface CreditReportView {
  id: string;
  bureau: string;
  mode: 'SIMULATOR' | 'LIVE';
  simulated: boolean;
  softPull: boolean;
  fetchedAt: string;
  expiresAt: string;
  nextEligiblePullAt: string;
  score: number;
  band: ScoreBand;
  bandLabel: string;
  identity: { name: string; panMasked: string };
  report: {
    accounts: CreditAccount[];
    enquiries: { id: string; date: string; purpose: string; lender: string }[];
    paymentHistory: { onTimePct: number; months: { month: string; status: string }[] };
    utilisation: { revolvingLimitMinor: number; revolvingBalanceMinor: number; pct: number };
    ageOfCredit: { oldestMonths: number; averageMonths: number };
    dues: { totalOverdueMinor: number; accountsWithDues: number };
  };
  factors: FactorView[];
  modelVersion: string;
}
export interface HistoryPoint { at: string; score: number; band: ScoreBand; bureau: string }
export interface AlertRow { id: string; kind: string; payload: Record<string, unknown>; readAt: string | null; createdAt: string }

export type SimAction =
  | { type: 'PAY_DOWN_UTILISATION'; targetPct: number }
  | { type: 'CLEAR_DUES' }
  | { type: 'NEW_ENQUIRY'; count: number }
  | { type: 'CLOSE_ACCOUNT'; accountId: string };
export interface SimResult {
  label: 'ESTIMATE';
  simulated: boolean;
  currentScore: number;
  estimatedScore: number;
  delta: number;
  likelyRange: { min: number; max: number };
  currentBand: ScoreBand;
  estimatedBand: ScoreBand;
  bandChanged: boolean;
  steps: { action: string; delta: number; rule: string; explanation: string }[];
  disclaimer: string;
}
export interface PlanAction {
  id: string;
  priority: number;
  title: string;
  why: string;
  howTo: string;
  expectedImpact: { minPoints: number; maxPoints: number; timeframe: string };
  suggestedReminderDays: number;
}
export interface Plan { label: 'ESTIMATE'; simulated: boolean; actions: PlanAction[] }

export interface Guide {
  weights: { key: string; label: string; weightPct: number; description: string }[];
  bands: { band: ScoreBand; min: number; max: number; label: string }[];
  weightsNote: string;
  softPull: string;
  dispute: { intro: string; steps: { title: string; body: string }[]; note: string };
}
