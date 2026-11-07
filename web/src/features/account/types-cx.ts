import type { MyApplication } from './types';

// E7/E8/E11 additions (application tracker, inbox, channel preferences, reviews, callbacks, referral).
export interface TrackerProduct { slug: string; name: string; category: string; vertical: 'LOAN' | 'INSURANCE' | string }
export interface MyApplicationSummary extends MyApplication {
  updatedAt: string;
  product: TrackerProduct;
  lender: { name: string } | null;
  statusSummary: { title: string; explanation: string; nextStep: string };
  pendingActions: number;
}
export interface ChecklistDoc { id: string; docType: string; status: string; statusLabel: string; rejectionReason: string | null; updatedAt: string }
export interface TimelineEntry { at: string; kind: string; title: string; description: string | null }
export interface ApplicationTracker extends Omit<MyApplicationSummary, 'lender' | 'openRequests'> {
  lender: { name: string; customerCare: { phone: string | null; email: string | null; url: string | null } } | null;
  sla: { expectedTatHours: number | null; text: string };
  documentChecklist: ChecklistDoc[];
  openRequests: { id: string; message: string; createdAt: string }[];
  timeline: TimelineEntry[];
}
export interface AccountTask { kind: 'UPLOAD_DOCUMENT' | 'ANSWER_INFO_REQUEST' | 'REVIEW_EXPERIENCE'; applicationId: string; reference: string; title: string; detail: string | null; link: string }
export interface InboxItem { id: string; kind: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }
export interface ChannelPurposeState { purpose: 'TRANSACTIONAL' | 'MARKETING'; optedIn: boolean; since: string | null; requiresExplicitOptIn: boolean; requiresMarketingConsent: boolean }
export interface ChannelState { channel: 'WHATSAPP' | 'SMS' | 'EMAIL' | 'PUSH'; label: string; available: boolean; simulated: boolean; purposes: ChannelPurposeState[] }
export interface ChannelPrefs {
  channels: ChannelState[];
  statements: Record<'WHATSAPP' | 'PUSH', Record<'TRANSACTIONAL' | 'MARKETING', { text: string; hash: string }>>;
  quietHours: { enabled: boolean; startHour: number; endHour: number };
  marketingConsent: boolean;
  notes: string[];
}
export interface PushConfig { available: boolean; simulated: boolean; publicKey: string | null; subscriptions: number }
export interface MyReview { id: string; rating: number; title: string | null; body: string | null; status: 'PENDING' | 'APPROVED' | 'REJECTED'; rejectionReason: string | null; verifiedPurchase: boolean; product: { slug: string; name: string } | null; reply: { body: string; at: string } | null; createdAt: string }
export interface EligibleReview { applicationId: string; reference: string; product: { slug: string; name: string } }
export interface MyCallback { id: string; status: string; topic: string | null; language: string | null; phone: string; windowStart: string | null; windowEnd: string | null; createdAt: string; note: string }
export interface MyReferral { code: string; shareUrl: string; alreadyReferred: boolean; stats: { signedUp: number; qualified: number; rewarded: number; rejected: number }; rewards: { enabled: boolean; note: string; ledger: { status: string; at: string; amount: null }[] } }
