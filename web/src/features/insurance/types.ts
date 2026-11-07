export const VERTICALS = ['health', 'term', 'car', 'two_wheeler', 'travel'] as const;
export type Vertical = (typeof VERTICALS)[number];
export const isVertical = (v: string | undefined): v is Vertical => !!v && (VERTICALS as readonly string[]).includes(v);

export interface Rider { key: string; label: string; description?: string; premiumMinor: string; selected: boolean }
export interface Discount { key: string; label: string; amountMinor: string }

/** Canonical features: `null` means the catalogue/insurer did not supply the value (never a guess). */
export interface Features {
  planName: string;
  insurerName: string;
  uin: string | null;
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
  brochureUrl: string | null;
  policyWordingUrl: string | null;
  exclusions: string[];
  notSupplied: string[];
  highlights: string[];
}

export interface Quote {
  id: string;
  status: 'QUOTED' | 'EXPIRED';
  insurer: { id: string; name: string };
  planName: string;
  product: { slug: string; publicId: string } | null;
  premium: { totalMinor: string; basePremiumMinor: string; gstMinor: string; gstBps: number; riders: Rider[]; discounts: Discount[]; period: 'ANNUAL' };
  sumInsuredMinor: string | null;
  termYears: number | null;
  features: Features;
  simulated: boolean;
  disclaimers: string[];
  quotedAt: string | null;
  expiresAt: string | null;
  selected: { leadReference: string } | null;
}

export type InsurerState = 'QUOTED' | 'PENDING' | 'FAILED' | 'DECLINED' | 'REFERRED' | 'EXPIRED';
export interface InsurerProgress { id: string; name: string; state: InsurerState; message?: string }

export interface QuoteResults {
  publicId: string;
  vertical: Vertical;
  status: 'PENDING' | 'QUOTED' | 'PARTIAL' | 'FAILED' | 'EXPIRED';
  expiresAt: string;
  progress: { total: number; responded: number; quoted: number; failed: number };
  insurers: InsurerProgress[];
  quotes: Quote[];
  totalQuotes: number;
  simulated: boolean;
  sort: string;
  ranking: { sort: string; note: string; sponsoredPlacements: false };
  disclosures: { solicitation: string; simulated: string | null };
}

export interface CreatedQuote { publicId: string; token: string; status: string; insurersTotal: number; expiresAt: string }

export interface Selection {
  reference: string;
  advisor: boolean;
  replayed?: boolean;
  quote: { id: string; insurer: string; planName: string; addOnKeys: string[]; totalPremiumMinor: string } | null;
  simulated: boolean;
  whatNext: string[];
}

export interface VehicleLookup { found: boolean; vehicle: { registrationNumber: string; make: string; model: string; variant: string; registrationYear: number; fuelType: string; rtoCity: string; simulated: boolean } | null }

export interface ConsentChoice { purpose: string; version: number; granted: boolean }

export interface ResultFilters {
  insurer: string[];
  features: string[];
  maxPremiumRupees: string;
  minCsrBps: string;
  minNetwork: string;
  sort: string;
}
