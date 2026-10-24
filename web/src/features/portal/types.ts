export type PublisherStatus = 'REGISTERED' | 'VERIFICATION_PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';
export type PublisherType = 'AFFILIATE' | 'INFLUENCER';
export interface Verification { kind: 'IDENTITY' | 'BUSINESS' | 'SOCIAL' | 'BANK'; status: 'PENDING' | 'VERIFIED' | 'REJECTED' }
export interface PortalMe {
  id: string; publicId: string; type: PublisherType; status: PublisherStatus; displayName: string;
  orgType: string | null; website: string | null; trafficSources: string[]; promoMethods: string[]; contentCategory: string | null;
  createdAt: string; approvedAt: string | null; verifications: Verification[]; canGenerateLinks: boolean;
}
export type ParticipationStatus = 'INVITED' | 'APPLIED' | 'APPROVED' | 'REJECTED' | 'REMOVED';
export interface PortalCampaign {
  id: string; code: string; name: string; description: string | null; status: 'ACTIVE' | 'SCHEDULED'; startsAt: string; endsAt: string;
  requiresContentApproval: boolean; promoTerms: string | null;
  landingPages: { id: string; path: string; label: string }[]; productIds: string[];
  creatives: { kind: 'BANNER' | 'BRIEF' | 'COPY' | 'VIDEO'; title: string; ref: string }[];
  myParticipation: { id: string; status: ParticipationStatus } | null;
}
export type ConversionType = 'LEAD' | 'QUALIFIED_LEAD' | 'APPLICATION' | 'PARTNER_CONFIRMED' | 'DISBURSED_OR_ISSUED';
export type ConversionStatus = 'VALID' | 'REJECTED' | 'REVERSED';
export interface Summary {
  range: { from: string; to: string; timeZone: string };
  clicks: { raw: number; valid: number; suspectedBot: number; uniqueConsentedVisitors: number };
  attributedLeads: number;
  conversions: Record<ConversionType, { valid: number; rejected: number; reversed: number }>;
  definitions: Record<string, string>;
}
export interface LeadRow { leadRef: string; attributedAt: string; method: 'CLICK' | 'PROMO_CODE'; flagged: boolean; stage: 'CONFIRMED' | 'CLOSED' | 'IN_PROGRESS'; conversions: { type: ConversionType; status: ConversionStatus; reason: string | null }[] }
export interface TrackingLink { id: string; url: string; code: string; campaignId: string; status: 'ACTIVE' | 'REVOKED'; expiresAt: string | null; createdAt: string; utm: Record<string, string> }
export interface ContentSubmission { id: string; participantId: string; kind: string; contentRef: string; disclosureIncluded: boolean; status: string; reviewNotes: string | null; reviewedBy: string | null; publishedUrl: string | null; createdAt: string }
export type CommissionStatus = 'PENDING' | 'UNDER_VALIDATION' | 'CONFIRMED' | 'REJECTED' | 'REVERSED' | 'PAYABLE' | 'APPROVED_FOR_PAYOUT' | 'PROCESSING' | 'PAID';
export interface PortalCommission { id: string; campaignId: string; amountMinor: string; currency: string; status: CommissionStatus; statusReason: string | null; holdUntil: string | null; createdAt: string }
export interface Balance { currency: string; confirmedHeldMinor: string; payableMinor: string; note: string }
export interface PayoutProfile { method: 'BANK' | 'UPI'; beneficiaryName: string; last4: string; verification: 'UNVERIFIED' | 'VERIFIED' | 'REJECTED'; version: number; updatedAt: string }
export type PayoutStatus = 'REQUESTED' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'PROCESSING' | 'PAID' | 'FAILED' | 'CANCELLED';
export interface Payout { id: string; amountMinor: string; currency: string; status: PayoutStatus; invoiceRef: string | null; createdAt: string; settledAt: string | null; utr: string | null }
export interface NotificationPref { channel: Channel; category: Category; enabled: boolean }
export type Channel = 'EMAIL' | 'SMS' | 'WHATSAPP';
export type Category = 'TRANSACTIONAL' | 'MARKETING';
export interface TicketSummary { id: string; subject: string; category: string; status: string; createdAt: string; updatedAt: string }
export interface TicketDetail { id: string; subject: string; category: string; status: string; createdAt: string; messages: { from: 'SUPPORT' | 'YOU'; body: string; at: string }[] }
