/**
 * Canonical insurance quote model. The core and the UI only ever see these shapes; every insurer-specific
 * request/response format lives inside an adapter (see InsuranceQuotePort).
 */
import type { QuoteVertical, QuoteInputs } from './request-schemas';

export type { QuoteVertical, QuoteInputs };

/** Catalogue plan an insurer can quote for (static features live in the catalogue, live quotes only price it). */
export interface CatalogPlan {
  productId: string;
  slug: string;
  publicId: string;
  name: string;
  uin: string | null;
  policyType: string;
  minCoverMinor: bigint | null;
  maxCoverMinor: bigint | null;
  minEntryAge: number | null;
  maxEntryAge: number | null;
  idvMinMinor: bigint | null;
  idvMaxMinor: bigint | null;
}

export interface InsurerContext {
  partnerId: string;
  partnerPublicId: string;
  displayName: string;
  /** PartnerIntegration.config (non-secret). */
  config: Record<string, unknown>;
  secretRef: string | null;
  catalogue: CatalogPlan[];
}

export interface QuoteRider {
  key: string;
  label: string;
  description?: string;
  /** Annual price before GST, in paise. */
  premiumMinor: bigint;
  /** Included in the headline premium because the customer asked for it. */
  selected: boolean;
}

export interface QuoteDiscount {
  key: string;
  label: string;
  amountMinor: bigint;
}

export interface AdapterPlan {
  /** Insurer's plan code; matched to the catalogue by product slug / publicId / UIN. */
  planCode: string;
  planName: string;
  /** Sum insured / IDV the premium was computed for. */
  sumInsuredMinor: bigint | null;
  termYears: number | null;
  /** Annual premium before optional riders and before GST, in paise. */
  basePremiumMinor: bigint;
  gstBps: number;
  riders: QuoteRider[];
  discounts: QuoteDiscount[];
  /** Feature facts the insurer asserts about this quote (extend the catalogue). */
  features?: Record<string, unknown>;
  responseRef?: string;
  validUntil?: Date;
}

export type AdapterOutcome =
  { status: 'QUOTED'; plans: AdapterPlan[] } | { status: 'DECLINED' | 'REFERRED'; reason: string };

export interface QuoteCallContext {
  signal: AbortSignal;
  timeoutMs: number;
  /** Stable per (request, insurer); lets an insurer dedupe retried calls. */
  idempotencyKey: string;
}

export interface InsuranceQuotePort {
  /** Registered adapter key stored in PartnerIntegration.adapter. */
  readonly key: string;
  /** Simulator adapters produce synthetic premiums; they are never selectable in production. */
  readonly isSimulator: boolean;
  supports(vertical: QuoteVertical): boolean;
  quote(
    vertical: QuoteVertical,
    inputs: QuoteInputs,
    insurer: InsurerContext,
    ctx: QuoteCallContext,
  ): Promise<AdapterOutcome>;
}

export const QUOTE_ADAPTERS = Symbol('INSURANCE_QUOTE_ADAPTERS');
export const VEHICLE_LOOKUP_PORT = Symbol('VEHICLE_LOOKUP_PORT');

export interface VehicleLookupResult {
  registrationNumber: string;
  make: string;
  model: string;
  variant: string;
  registrationYear: number;
  fuelType: string;
  rtoCode: string;
  rtoCity: string;
  /** True for the dev simulator: never present as an RTO/VAHAN record. */
  simulated: boolean;
}

export interface VehicleLookupPort {
  readonly key: string;
  readonly isSimulator: boolean;
  lookup(
    registrationNumber: string,
    kind: 'car' | 'two_wheeler',
  ): Promise<VehicleLookupResult | null>;
}

/** Features normalised across insurers so plans can be compared side by side. `null` = not supplied. */
export interface CanonicalFeatures {
  planName: string;
  insurerName: string;
  uin: string | null;
  policyType: string | null;
  csr: { bps: number; year: number | null; source: string | null } | null;
  networkHospitals: number | null;
  networkGarages: number | null;
  cashless: boolean | null;
  roomRent: string | null;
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
  payoutOptions: string[] | null;
  tripType: string | null;
  geography: string[] | null;
  claimProcess: string | null;
  riders: { key: string; label: string; optional: boolean }[];
  exclusions: string[];
  brochureUrl: string | null;
  policyWordingUrl: string | null;
  /** Keys whose value the catalogue/insurer did not supply (UI shows "Not supplied", never a guess). */
  notSupplied: string[];
  /** Short, factual highlights derived only from supplied fields. */
  highlights: string[];
}

export class QuoteAdapterError extends Error {
  constructor(
    message: string,
    readonly code: 'TIMEOUT' | 'UNAVAILABLE' | 'CIRCUIT_OPEN' | 'BAD_RESPONSE' | 'AUTH',
  ) {
    super(message);
  }
}
