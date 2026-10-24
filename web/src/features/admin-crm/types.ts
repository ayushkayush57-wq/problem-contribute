export type Vertical = 'LOAN' | 'INSURANCE' | 'OTHER';
export const VERTICALS: Vertical[] = ['LOAN', 'INSURANCE', 'OTHER'];
export const LEAD_STATUSES = ['NEW','CONSENT_PENDING','CONSENT_VERIFIED','QUALIFIED','INVALID','DUPLICATE','ASSIGNED','CONTACT_ATTEMPTED','CONTACTED','FOLLOW_UP_REQUIRED','INTERESTED','PARTNER_SUBMITTED','PARTNER_ACCEPTED','APPLICATION_STARTED','APPLICATION_COMPLETED','APPROVED_BY_PARTNER','REJECTED_BY_PARTNER','DISBURSED','POLICY_ISSUED','CONVERTED','LOST','CLOSED'];
export const APPLICATION_STATUSES = ['STARTED','DOCUMENTS_PENDING','SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','DISBURSED','POLICY_ISSUED','CANCELLED','EXPIRED','COMPLETED'];
export const TICKET_STATUSES = ['OPEN','IN_PROGRESS','PENDING_REQUESTER','RESOLVED','CLOSED'];

export interface Lead {
  id: string; publicId: string; status: string; vertical: Vertical; category: string; product: { slug: string; name: string } | null; source: string;
  name: string; phone: string; city: string | null; requestedAmountMinor: string | null; priority: number; teamId: string | null; assignedUserId: string | null; assignedAt: string | null;
  nextFollowUpAt: string | null; slaDueAt: string | null; slaBreachedAt: string | null; firstContactAt: string | null; disqualifiedReason: string | null; duplicateOfId: string | null;
  publisherId: string | null; campaignId: string | null; createdAt: string; updatedAt: string;
}
export interface LeadEvent { id: string; leadId: string; type: string; fromStatus: string | null; toStatus: string | null; actorId: string | null; provenance: string; evidence: string | null; metadata: unknown; createdAt: string }
export interface LeadDetail extends Lead {
  events: LeadEvent[];
  notes: { id: string; leadId: string; authorId: string; body: string; createdAt: string }[];
  followups: { id: string; leadId: string; assignedTo: string; dueAt: string; note: string | null; completedAt: string | null; remindedAt: string | null; createdAt: string }[];
  contacts: { id: string; leadId: string; actorId: string; channel: string; outcome: string; note: string | null; createdAt: string }[];
  assignments: { id: string; fromUserId: string | null; toUserId: string; teamId: string | null; method: string; actorId: string | null; reason: string | null; createdAt: string }[];
  submissions: { id: string; partnerId: string; status: string; attempts: number; sentAt: string | null; partnerRef: string | null; lastError: string | null }[];
  application: { publicId: string; reference: string; status: string } | null;
}
export interface PartnerOption { partnerId: string; partnerName: string; eligible: boolean; reasons: string[] }
export interface BulkResult { leadId: string; ok: boolean; error?: string }
export interface MyFollowup { id: string; leadId: string; assignedTo: string; dueAt: string; note: string | null; remindedAt: string | null; createdAt: string; lead: { publicId: string; name: string; status: string } }

export interface AppListItem { id: string; publicId: string; reference: string; status: string; createdAt: string; productId: string; partnerId: string; leadId: string }
export interface AppDetail extends AppListItem {
  customerId: string | null; partnerRef: string | null; rejectionReason: string | null; verificationStatus: string; updatedAt: string;
  events: { id: string; fromStatus: string | null; toStatus: string; provenance: string; actorId: string | null; evidence: string | null; createdAt: string }[];
  documents: { id: string; docType: string; status: string; filename: string | null; mime: string | null; sizeBytes: number | null; reviewNote: string | null }[];
  infoRequests: { id: string; message: string; status: string; createdBy: string; createdAt: string; fulfilledAt: string | null }[];
}
export interface Customer { id: string; fullName: string | null; phone: string; city: string | null; createdAt: string; anonymized: boolean }
export interface PrivacyRequest { id: string; customerId: string; type: string; status: string; details: string | null; dueAt: string; handledBy: string | null; resolution: string | null; createdAt: string; completedAt: string | null; customer: { publicId: string } }
export interface TicketItem { id: string; publicId: string; subject: string; category: string; priority: number; status: string; requesterType: string; assignedTo: string | null; slaDueAt: string | null; firstResponseAt: string | null; createdAt: string }
export interface TicketDetail extends TicketItem { requesterUserId: string; relatedRef: string | null; closedAt: string | null; updatedAt: string; messages: { id: string; authorType: string; authorUserId: string | null; body: string; internal: boolean; createdAt: string }[] }
export interface RoutingRule { id: string; name: string; priority: number; active: boolean; conditions: Record<string, unknown>; teamId: string; createdAt: string }
export interface Team { id: string; name: string; active: boolean; createdAt: string; members: { teamId: string; userId: string; active: boolean; maxOpenLeads: number; lastAssignedAt: string | null }[]; rules: RoutingRule[] }
export interface NotifTemplate { id: string; key: string; channel: 'EMAIL' | 'SMS' | 'WHATSAPP'; locale: string; category: string; subject: string | null; body: string; allowedVariables: string[]; active: boolean; version: number; updatedBy: string | null; updatedAt: string }
export interface NotifLog { id: string; channel: string; templateKey: string; toMasked: string; status: string; skipReason: string | null; attempts: number; provider: string | null; error: string | null; createdAt: string; sentAt: string | null }
export interface IntegrationHealth { partner: { id: string; publicId: string; name: string; status: string }; kind: string; adapter: string; mode: string; enabled: boolean; status: string; last24h: { delivered: number; failed: number; successRate: number | null }; lastSuccessAt: string | null; inboundWebhooks: { total: number; lastAt: string | null }; warnings: string[] }
export interface WebhookEvent { id: string; source: string; eventId: string; type: string; signatureOk: boolean; result: string | null; receivedAt: string }
export interface SystemStatus {
  database: string; queue: Record<string, number | boolean> & { oldestDueAgeSeconds?: number; workerEnabledHere?: boolean };
  clickBuffer: { pending: number; dropped: number }; webhooks: { problemsLastHour: number }; notifications24h: Record<string, number>;
  adapters: { kind: string; provider: string; simulator: boolean }[]; productionReadiness: { environment: string; ok: boolean; warnings: string[] };
}
export interface Setting { key: string; description: string; value: unknown; isDefault: boolean; requiresApproval: boolean; updatedAt: string | null; pendingApproval: { id: string; entityId: string; payload: { key: string; value: unknown } } | null }
export interface Flag { id: string; key: string; enabled: boolean; description: string | null; updatedBy: string | null; updatedAt: string }
export interface StaffUser { id: string; email: string; fullName: string; status: string; type: string; lastLoginAt: string | null; createdAt: string; roles: string[] }
export interface Role { id: string; key: string; name: string; isSystem: boolean; permissions: string[] }
export interface Permission { id: string; key: string; description: string }
export interface AuditEntry { id: string; actorId: string | null; actorType: string; action: string; entityType: string | null; entityId: string | null; metadata: Record<string, unknown> | null; ip: string | null; requestId: string | null; hash: string; createdAt: string }
export type Obj = Record<string, unknown>;
