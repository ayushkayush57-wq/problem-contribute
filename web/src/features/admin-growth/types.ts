/** Types mirror docs/_parts/B-portal-campaigns-finance.md. Money is a paise string unless noted. */
export type PublisherType = 'AFFILIATE' | 'INFLUENCER';
export type PublisherStatus = 'REGISTERED' | 'VERIFICATION_PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';
export const PUBLISHER_STATUSES: PublisherStatus[] = ['VERIFICATION_PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'ACTIVE', 'SUSPENDED', 'TERMINATED', 'REGISTERED'];

export interface Publisher {
  id: string; publicId: string; type: PublisherType; status: PublisherStatus; displayName: string;
  orgType: string | null; website: string | null; trafficSources: string[]; promoMethods: string[];
  contentCategory: string | null; createdAt: string; approvedAt: string | null;
}
export type VerificationKind = 'IDENTITY' | 'BUSINESS' | 'SOCIAL' | 'BANK';
export type VerificationStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';
export interface Verification {
  id: string; publisherId: string; kind: VerificationKind; status: VerificationStatus;
  reference: string | null; notes: string | null; reviewedBy: string | null; reviewedAt: string | null; createdAt: string;
}
export interface PublisherDetail extends Publisher {
  email: string; statusReason: string | null;
  socialProfiles: { platform: string; url: string; followers?: number }[];
  verifications: Verification[];
}
export interface LedgerEntry {
  id: string; publisherId: string; currency: string; bucket: 'PENDING' | 'PAYABLE'; entryType: string; amountMinor: string;
  commissionId: string | null; payoutId: string | null; reversesEntryId: string | null; groupId: string; reason: string | null;
  createdBy: string | null; idempotencyKey: string; createdAt: string;
}
export interface PublisherLedger { balances: { pendingMinor: string; payableMinor: string }; entries: LedgerEntry[] }

export type CampaignStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'SCHEDULED' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED' | 'ARCHIVED';
export const CAMPAIGN_STATUSES: CampaignStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED', 'ARCHIVED'];
export type ConversionType = 'LEAD' | 'QUALIFIED_LEAD' | 'APPLICATION' | 'PARTNER_CONFIRMED' | 'DISBURSED_OR_ISSUED';
export const CONVERSION_TYPES: ConversionType[] = ['LEAD', 'QUALIFIED_LEAD', 'APPLICATION', 'PARTNER_CONFIRMED', 'DISBURSED_OR_ISSUED'];
export interface Campaign {
  id: string; publicId: string; code: string; name: string; description: string | null; categoryId: string | null; status: CampaignStatus;
  ownerId: string; startsAt: string; endsAt: string; geo: string[]; audience: string | null; requiresContentApproval: boolean;
  attributionWindowDays: number; attributionModel: 'FIRST_TOUCH' | 'LAST_TOUCH'; qualifyingEvent: ConversionType;
  budgetMinor: string | null; committedMinor: string; maxConversions: number | null; dailyConversionCap: number | null; conversionsUsed: number;
  promoTerms: string | null; complianceNotes: string | null; submittedBy: string | null; approvedBy: string | null; approvedAt: string | null;
  createdAt: string; updatedAt: string;
}
export interface LandingPage { id: string; campaignId: string; path: string; label: string }
export interface Creative { id: string; campaignId: string; kind: 'BANNER' | 'BRIEF' | 'COPY' | 'VIDEO'; title: string; ref: string; approved: boolean }
export interface CampaignDetail extends Campaign {
  products: { campaignId: string; productId: string }[]; landingPages: LandingPage[]; creatives: Creative[];
  _count: { participants: number; links: number };
}
export type SubmissionVerdict = 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
export interface ContentSubmission { id: string; status: string; [k: string]: unknown }
export type ParticipantStatus = 'INVITED' | 'APPLIED' | 'APPROVED' | 'REJECTED' | 'REMOVED';
export interface Participant {
  id: string; campaignId: string; publisherId: string; status: ParticipantStatus; pitch: string | null; terms: Record<string, unknown>;
  decidedBy: string | null; decidedAt: string | null; createdAt: string;
  publisher: { publicId: string; displayName: string; type: PublisherType; status: PublisherStatus };
  submissions: ContentSubmission[];
}
export interface ProductRow { id: string; name: string; slug?: string; status?: string; category?: { key: string; vertical: string }; partner?: { displayName: string } }

export type ConversionStatus = 'VALID' | 'REJECTED' | 'REVERSED';
export interface Conversion {
  id: string; leadId: string; publisherId: string; campaignId: string; type: ConversionType; status: ConversionStatus; reason: string | null;
  amountMinor: string | null; source: 'SYSTEM' | 'PARTNER' | 'ADMIN'; externalRef: string | null; isQualifying: boolean;
  occurredAt: string; reversedAt: string | null; reversedBy: string | null; createdAt: string; lead: { publicId: string; status: string };
}
export interface AttributionLookup {
  attribution: { id: string; leadId: string; linkId: string | null; publisherId: string; campaignId: string; clickId: string | null; method: 'CLICK' | 'PROMO_CODE'; model: string; fraudFlag: string | null; evidence: Record<string, unknown>; attributedAt: string } | null;
  conversions: Omit<Conversion, 'lead'>[];
}

export type CommissionStatus = 'PENDING' | 'UNDER_VALIDATION' | 'CONFIRMED' | 'REJECTED' | 'REVERSED' | 'PAYABLE' | 'APPROVED_FOR_PAYOUT' | 'PROCESSING' | 'PAID';
export const COMMISSION_STATUSES: CommissionStatus[] = ['PENDING', 'UNDER_VALIDATION', 'CONFIRMED', 'REJECTED', 'REVERSED', 'PAYABLE', 'APPROVED_FOR_PAYOUT', 'PROCESSING', 'PAID'];
export interface Commission {
  id: string; publisherId: string; campaignId: string; conversionId: string; ruleId: string | null; amountMinor: string; currency: string;
  status: CommissionStatus; calc: Record<string, unknown>; statusReason: string | null; holdUntil: string | null; confirmedAt: string | null;
  payableAt: string | null; payoutId: string | null; createdAt: string; updatedAt: string;
}
export type RuleModel = 'FIXED' | 'PERCENT' | 'HYBRID' | 'TIERED';
export interface RuleTier { minCount: number; fixedMinor?: number; percentBps?: number }
export interface CommissionRule {
  id: string; name: string; trigger: ConversionType; model: RuleModel; categoryId: string | null; productId: string | null; campaignId: string | null; publisherId: string | null;
  fixedMinor: string | null; percentBps: number | null; tiers: RuleTier[]; maxPerConversionMinor: string | null; currency: string; priority: number;
  effectiveFrom: string; effectiveTo: string | null; active: boolean; createdBy: string; approvedBy: string | null; createdAt: string;
}
export interface CommissionDetail extends Commission { rule: CommissionRule | null; ledger: LedgerEntry[] }
export interface ApprovalAck { approvalId: string; status: 'PENDING_APPROVAL' }

export interface Liability {
  currency: string; estimatedMinor: string; confirmedHeldMinor: string; payableMinor: string; payoutsInFlightMinor: string; payoutsInFlightCount: number;
  paidMinor: string; paidCount: number; commissionsByStatus: Partial<Record<CommissionStatus, { count: number; amountMinor: string }>>;
  definitions: Record<string, string>;
}
export interface Reconciliation { checkedAt: string; ok: boolean; issues: { kind: string; ref: string; detail: string }[] }

export type PayoutStatus = 'REQUESTED' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'PROCESSING' | 'PAID' | 'FAILED' | 'CANCELLED';
export const PAYOUT_STATUSES: PayoutStatus[] = ['REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED'];
export interface Payout {
  id: string; publicId: string; publisherId: string; amountMinor: string; currency: string; status: PayoutStatus; profileVersion: number;
  invoiceRef: string | null; taxMetadata: { panLast4?: string }; reviewedBy: string | null; approvedBy: string | null; executedBy: string | null;
  decisionNote: string | null; createdAt: string; updatedAt: string;
  transactions: { status: 'INITIATED' | 'PAID' | 'FAILED'; providerRef: string | null; settledAt: string | null }[];
  _count: { commissions: number };
}
export interface BatchResult { batchId: string; results: { payoutId: string; ok: boolean; error?: string; providerRef?: string }[] }

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export interface ApprovalRequest {
  id: string; type: string; entityType: string; entityId: string; payload: Record<string, unknown>; status: ApprovalStatus;
  requestedBy: string; decidedBy: string | null; decisionNote: string | null; requestedAt: string; decidedAt: string | null;
}

/** GET /admin/campaigns/:id/links */
export interface TrackingLinkRow {
  id: string; code: string; status: 'ACTIVE' | 'REVOKED'; expiresAt: string | null; createdAt: string;
  clicks: number; validClicks: number;
  publisher: { id: string; publicId: string; name: string };
}
/** GET /admin/payout-profiles/:publisherId. Non-secret fields only; the API never returns the full account or UPI id. */
export interface PayoutProfileView {
  method: 'BANK' | 'UPI'; beneficiaryName: string; last4: string; masked: string;
  verification: 'UNVERIFIED' | 'VERIFIED' | 'REJECTED'; version: number; verifiedAt: string | null; updatedAt: string;
}
