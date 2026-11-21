export type PartnerRole = 'OWNER' | 'ADMIN' | 'OPS' | 'VIEWER';
export interface PartnerMe {
  email: string | null;
  fullName: string;
  role: PartnerRole;
  partner: { publicId: string; name: string };
}

export type SlaState = 'NONE' | 'OPEN' | 'DUE_SOON' | 'BREACHED' | 'MET' | 'MET_LATE';
export interface SlaTimer {
  dueAt: string | null;
  state: SlaState;
  elapsedHours: number | null;
}
export interface LeadSla {
  firstResponse: SlaTimer;
  decision: SlaTimer;
  breached: boolean;
}

export interface PartnerLead {
  ref: string;
  status: string;
  vertical: string;
  category: string;
  product: { slug: string; name: string } | null;
  name: string;
  phone: string;
  city: string | null;
  requestedAmountMinor: string | null;
  outcomeAmountMinor: string | null;
  submittedAt: string;
  submissionStatus: string;
  partnerRef: string | null;
  updatedAt: string;
  canReveal: boolean;
  sla: LeadSla;
}
export interface TimelineItem {
  id: string;
  type: string;
  status: string | null;
  by: string;
  evidence: string | null;
  at: string;
}
export interface PartnerLeadDetail extends PartnerLead {
  application: { reference: string; status: string } | null;
  sharedFields: string[];
  timeline: TimelineItem[];
  allowedEvents: string[];
}
export interface Revealed {
  name: string;
  phone: string | null;
  email: string | null;
}
export interface LeadDoc {
  id: string;
  docType: string;
  filename: string | null;
  mime: string | null;
  sizeBytes: number | null;
  status: string;
}

export interface Dashboard {
  range: { from: string; to: string };
  received: number;
  accepted: number;
  inProgress: number;
  sanctioned: number;
  disbursed: number;
  rejected: number;
  slaBreaches: number;
  rejectionReasons: { reason: string; count: number }[];
  metrics: {
    acceptanceRatePct: number | null;
    sanctionRatePct: number | null;
    disbursalRatePct: number | null;
    avgFirstResponseHours: number | null;
    avgDecisionTatHours: number | null;
  };
  definitions: Record<string, string>;
}
export interface SlaView {
  policy: {
    firstResponseHours: number | null;
    decisionHours: number | null;
    dailyLeadCap: number | null;
    monthlyLeadCap: number | null;
  } | null;
  last30Days: { breaches: number } & Dashboard['metrics'];
}

export interface Slab {
  id: string;
  version: number;
  status: string;
  rateBps: number;
  feeBps: number | null;
  minScore: number | null;
  maxScore: number | null;
  minAmountMinor: string | null;
  maxAmountMinor: string | null;
  minTenureMonths: number | null;
  maxTenureMonths: number | null;
  effectiveFrom: string;
}
export interface PartnerProduct {
  id: string;
  publicId: string;
  name: string;
  category: string;
  vertical: string;
  status: string;
  lastVerifiedAt: string | null;
  dataSource: string | null;
  minRateBps: number | null;
  maxRateBps: number | null;
  slabs: Slab[];
}

export interface FeedRun {
  id: string;
  kind: string;
  status: string;
  rowsOk: number;
  rowsFailed: number;
  createdAt: string;
  finishedAt: string | null;
  decision: 'PENDING' | 'APPLIED' | 'REJECTED';
  decisionNote: string | null;
  slabsCreated: number | null;
  rowErrors: { row: number; messages: string[] }[];
  preview: Record<string, unknown>[];
  partner?: string;
  partnerId?: string;
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  partner?: { displayName: string };
}
export interface NewApiKey extends ApiKey {
  key: string;
}
export interface WebhookInfo {
  endpoint: string;
  signingConfigured: boolean;
  mode: string | null;
  eventTypes: string[];
  signature: string;
  note: string;
}
export interface Delivery {
  id: string;
  eventId: string;
  type: string;
  result: string | null;
  signatureOk: boolean;
  receivedAt: string;
  leadRef: string | null;
  via: string;
}

export interface Invoice {
  id: string;
  publicId: string;
  partnerId: string;
  partner?: string;
  period: string;
  status: string;
  amountMinor: string;
  gstMinor: string;
  totalMinor: string;
  lineCount: number;
  issuedAt: string | null;
  paidAt: string | null;
  createdAt: string;
}
export interface InvoiceLine {
  leadRef: string;
  event: string;
  date: string;
  basisMinor: string | null;
  amountMinor: string;
}
export interface InvoiceDetail extends Invoice {
  lines: InvoiceLine[];
  legalName: string;
  warnings?: string[];
}
export interface Diff {
  leadRef: string;
  kind: 'ONLY_IN_INVOICE' | 'ONLY_IN_STATEMENT' | 'AMOUNT_DIFF';
  invoiceMinor: string | null;
  statementMinor: string | null;
  diffMinor: string;
}
export interface Recon {
  id: string;
  period: string;
  reconStatus: string;
  note?: string;
  invoice?: string;
  invoiceLines?: number;
  statementLines?: number;
  matched?: number;
  diffCount?: number;
  netDiffMinor?: string;
  diffs: Diff[];
}
export interface StatementRow {
  id: string;
  partner?: string;
  partnerId: string;
  period: string;
  reconStatus: string;
  diffCount: number | null;
  netDiffMinor: string | null;
  createdAt: string;
}

export interface TeamMember {
  id: string;
  email: string | null;
  fullName: string;
  role: PartnerRole;
  disabled: boolean;
  lastLoginAt: string | null;
}
