/** Mirrors docs/e4-eligibility.md (API contracts). Money is paise as strings; rates are basis points. */
export type Verdict = 'ELIGIBLE' | 'MAYBE' | 'NOT_ELIGIBLE';
export type CheckStatus = 'pass' | 'fail' | 'unknown' | 'near';
export interface Reason { code: string; message: string; passed: boolean; status: CheckStatus }

export interface Offer {
  offerId: string;
  productSlug: string;
  productName: string;
  lender: { id: string; name: string };
  verdict: Verdict;
  placement: 'SPONSORED_SLOT' | 'ORGANIC' | 'NOT_ELIGIBLE';
  rank: number | null;
  matchScore: number;
  components: { fit: number; rate: number; cost: number; speed: number; features: number };
  sponsored: boolean;
  reasons: Reason[];
  amount: { indicativeMinor: string | null; maxMinor: string | null; limitedBy: string } | null;
  rate: { bps: number | null; label: 'ESTIMATED' | 'STARTING_AT' | 'UNKNOWN'; minBps: number | null; maxBps: number | null; slabId: string | null } | null;
  tenureMonths: number | null;
  emiMinor: string | null;
  aprBps: number | null;
  totalInterestMinor: string | null;
  totalCostMinor: string | null;
  totalPayableMinor: string | null;
  fees: { basis: string; upfrontMinor: string; gstMinor: string; platformMinor: string; lines: { kind: string; label: string; amountMinor: string; gstMinor: string; platform: boolean }[] } | null;
  affordability: { emiToIncomeBps: number | null; totalObligationsBps: number | null; level: 'COMFORTABLE' | 'WATCH' | 'HIGH' | 'UNKNOWN'; warning: string | null } | null;
  assumptions: string[];
  ruleSource: { source: string; version: number | null };
  speed: { instant: boolean | null; tatHours: number | null };
  dataSource: string | null;
  lastVerifiedAt: string | null;
}

export interface EligibilityResult {
  id: string;
  category: string;
  status: string;
  saved: boolean;
  expiresAt: string;
  createdAt: string;
  evaluatedAt: string;
  profile: Record<string, unknown>;
  sponsored: Offer[];
  offers: Offer[];
  ineligible: Offer[];
  meta: { productsEvaluated: number; ranking: { weights: Record<string, number>; formula: string }; disclaimer: string };
  /** only on creation */
  accessToken?: string;
}

export interface ConsentChoice { purpose: string; version: number; granted: boolean }

export interface DraftView {
  id: string;
  stage: string;
  product: { slug: string; name: string };
  offerId: string | null;
  leadReference: string | null;
  data: Record<string, unknown>;
  applicationId: string | null;
  expiresAt: string;
  updatedAt: string;
}
export interface StartResult { draft: DraftView; resumeToken: string | null; replayed: boolean }
