/** Contracts for docs/wave2-c-retention.md. Money is paise as a string. */
export type PolicyType = 'HEALTH' | 'TERM_LIFE' | 'LIFE_SAVINGS' | 'MOTOR_CAR' | 'MOTOR_TWO_WHEELER' | 'TRAVEL' | 'HOME' | 'PERSONAL_ACCIDENT' | 'OTHER';
export type Frequency = 'SINGLE' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';
export type TrackedStatus = 'ACTIVE' | 'LAPSED' | 'EXPIRED' | 'CANCELLED';

export interface ClaimGuide { type: string; title: string; before: string[]; steps: string[]; documents: string[]; tips: string[] }
export interface CareContact { insurer?: string; lender?: string; phone: string | null; email: string | null; url: string | null }

export interface Policy {
  id: string; insurerName: string; type: PolicyType; policyNumberMasked: string; policyNumber?: string;
  startDate: string; endDate: string; daysToRenewal: number; sumAssuredMinor: string | null; premiumMinor: string | null;
  premiumFrequency: Frequency | null; nextPremiumDue: string | null; status: TrackedStatus; source: 'MANUAL' | 'PLATFORM'; sourceLabel: string;
  application: { id: string; reference: string } | null; insurerContact: CareContact | null; remindersMuted: boolean; createdAt: string; claimGuide?: ClaimGuide;
}
export interface PolicySuggestion { applicationId: string; reference: string; insurerName: string | null; productName: string | null; note: string }
export interface PolicyInput {
  insurerName: string; type: PolicyType; policyNumber: string; startDate: string; endDate: string;
  sumAssuredMinor?: string; premiumMinor?: string; premiumFrequency?: Frequency; nextPremiumDue?: string; applicationId?: string;
}

export interface Loan {
  id: string; lenderName: string; loanType: string; accountRefMasked: string | null; principalMinor: string | null; outstandingMinor: string | null;
  emiMinor: string; interestRateBps: number | null; emiDay: number; tenureEndDate: string | null; status: TrackedStatus; source: 'MANUAL' | 'PLATFORM';
  sourceLabel: string; lenderContact: CareContact | null; remindersMuted: boolean; createdAt: string;
}
export interface LoanInput {
  lenderName: string; loanType: string; accountRef?: string; principalMinor?: string; outstandingMinor?: string; emiMinor: string;
  interestRateBps?: number; emiDay: number; tenureEndDate?: string;
}

export type ReminderKind = 'EMI_DUE' | 'POLICY_RENEWAL' | 'PREMIUM_DUE' | 'DOC_EXPIRY';
export type ReminderChannel = 'SMS' | 'EMAIL' | 'PUSH' | 'WHATSAPP';
export interface ReminderRule { kind: ReminderKind; leadDays: number[]; channels: ReminderChannel[]; active: boolean; isDefault: boolean }
export interface ReminderRow {
  id: string; kind: ReminderKind; channel: ReminderChannel; status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED' | 'CANCELLED';
  dueDate: string; notifyAt: string; sentAt: string | null; note: string | null; marketing: boolean;
  subject: { type: 'policy' | 'loan' | 'vault_document'; id: string | null; label: string | null };
}

// ── staff ──
export type Sla = 'BREACHED' | 'DUE_SOON' | 'ON_TRACK' | 'NONE';
export interface WorkItem {
  key: string; kind: 'NEW_LEAD' | 'CALLBACK' | 'NEXT_ACTION'; title: string; subtitle: string | null; leadId: string | null; leadPublicId: string | null;
  callbackId: string | null; nextActionId: string | null; phone: string | null; status: string; assignedUserId: string | null; dueAt: string | null;
  sla: Sla; overdueMinutes: number | null; createdAt: string;
}
export interface QueueMeta { page: number; pageSize: number; total: number; counts: { breached: number; dueSoon: number; newLeads: number; callbacks: number; nextActions: number }; capped: { perSource: number } }
export type CallOutcome = 'CONNECTED_INTERESTED' | 'CONNECTED_NOT_INTERESTED' | 'CALL_BACK_LATER' | 'NO_ANSWER' | 'WRONG_NUMBER' | 'DOCS_PENDING' | 'CONVERTED' | 'DO_NOT_CONTACT';
export interface Workspace {
  lead: { id: string; publicId: string; name: string; phone: string; city: string | null; status: string; vertical: string; product: string | null; requestedAmountMinor: string | null; assignedUserId: string | null; createdAt: string; firstContactAt: string | null; sla: Sla; slaDueAt: string | null };
  canRevealContact: boolean; canChangeStatus: boolean; openRiskSignals: number | null;
  nextActions: { id: string; action: string; dueAt: string; sla: Sla; assignedUserId: string }[];
  callbacks: { id: string; status: string; topic: string | null; windowEnd: string | null; createdAt: string; open: boolean }[];
  dispositions: CallOutcome[];
  timeline: { at: string; type: string; title: string; detail: string | null; by: string | null }[];
}
export interface CallResult { noteId: string; nextActionId: string | null; redacted: boolean; status: string; statusChanged: boolean; callback: 'ATTEMPT_LOGGED' | 'CLOSED' | null }

export interface RiskSignal {
  id: string; kind: string; score: number; level: 'LOW' | 'MEDIUM' | 'HIGH'; detail: Record<string, unknown>; reviewStatus: 'NEW' | 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE'; reviewedAt: string | null; createdAt: string;
  lead: { id: string; publicId: string; name: string; phone: string; status: string; source: string; product: string | null; createdAt: string };
}
export interface FraudSummary { openSignals: number; highRiskOpen: number; openGroups: number; byReview: Record<string, number>; partnerSharingBlocked: boolean; blockMinScore: number }
export interface DupGroup { id: string; keyKind: string; status: 'OPEN' | 'CONFIRMED' | 'DISMISSED'; leadCount: number; firstSeenAt: string; lastSeenAt: string }
export interface DupGroupDetail extends DupGroup { note: string | null; reviewedAt: string | null; members: { id: string; publicId: string; name: string; phone: string; status: string; source: string; product: string | null; createdAt: string; duplicateOfId: string | null }[] }
