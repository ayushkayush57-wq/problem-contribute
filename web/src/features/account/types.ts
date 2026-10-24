export interface Me { id: string; fullName: string | null; phone: string; email: string | null; city: string | null; marketingOptIn: boolean }
export interface UserConsent { purpose: string; version: number; granted: boolean; at: string }
export type PrivacyType = 'ACCESS' | 'CORRECTION' | 'DELETION' | 'WITHDRAW_CONSENT';
export interface PrivacyRequest { id: string; type: PrivacyType; status: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED' | 'REJECTED'; dueAt: string; createdAt: string; completedAt: string | null }
export interface SavedProductRef { slug: string; name: string }
export type CustomerLeadStatus = 'RECEIVED' | 'IN_PROGRESS' | 'WITH_PROVIDER' | 'PROCESSED' | 'DECLINED_BY_PROVIDER' | 'CLOSED';
export interface MyLead { id: string; product: { slug: string; name: string } | null; status: CustomerLeadStatus | string; createdAt: string }
export type ApplicationStatus = 'STARTED' | 'DOCUMENTS_PENDING' | 'SUBMITTED' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'DISBURSED' | 'POLICY_ISSUED' | 'CANCELLED' | 'EXPIRED' | 'COMPLETED';
export type DocStatus = 'REQUESTED' | 'PENDING_SCAN' | 'UPLOADED' | 'VERIFIED' | 'REJECTED' | 'INFECTED';
export interface MyApplication { id: string; reference: string; status: ApplicationStatus; rejectionReason: string | null; documents: { id: string; docType: string; status: DocStatus | string }[]; openRequests: { id: string; message: string }[]; createdAt: string }
export type Channel = 'EMAIL' | 'SMS' | 'WHATSAPP';
export type NotifCategory = 'TRANSACTIONAL' | 'MARKETING';
export interface NotifPref { channel: Channel; category: NotifCategory; enabled: boolean }
export type TicketCategory = 'GENERAL' | 'APPLICATION' | 'PAYOUT' | 'ACCOUNT' | 'TECHNICAL' | 'PRIVACY';
export interface TicketRow { id: string; subject: string; category: TicketCategory | string; status: string; createdAt: string; updatedAt: string }
export interface TicketDetail { id: string; subject: string; category: string; status: string; createdAt: string; messages: { from: 'SUPPORT' | 'YOU'; body: string; at: string }[] }
