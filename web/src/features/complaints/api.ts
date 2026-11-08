import { get, post } from '@/lib/api/client';

export interface GrievanceOfficer { name: string; email: string; phone: string; address: string }
export interface ComplaintMeta {
  categories: { key: string; label: string }[]; slaHours: number; reopenDays: number; grievanceOfficer: GrievanceOfficer | null;
}
export interface TimelineEntry { id: string; type: string; actor: string; toStatus: string | null; title: string; note: string | null; at: string }
export interface ComplaintSummary {
  id: string; category: string; categoryLabel: string; subject: string; status: string;
  product: { slug: string; name: string } | null; lender: string | null; application: { id: string; reference: string } | null;
  openedAt: string; slaDueAt: string; resolvedAt: string | null; resolution: string | null; slaBreached: boolean;
  canMessage?: boolean; canReopen?: boolean; canEscalate?: boolean; canRate?: boolean; csat?: number | null; escalated?: boolean;
}
export interface ComplaintDetail extends ComplaintSummary { body?: string; timeline: TimelineEntry[]; grievanceOfficer: GrievanceOfficer | null }

export interface StatBlock { opened: number; resolved: number; avgResolutionHours: number | null; withinSlaPercent: number | null; avgSatisfaction: number | null; satisfactionResponses: number }
export interface Transparency {
  period: { from: string; to: string }; updatedAt: string | null; slaHours: number;
  totals: StatBlock & { currentlyOpen: number; currentlyOverdue: number };
  byCategory: (StatBlock & { category: string; label: string })[];
  byMonth: (StatBlock & { month: string })[];
  grievanceOfficer: GrievanceOfficer | null;
}

export const ck = {
  meta: ['complaints', 'meta'] as const, transparency: ['complaints', 'transparency'] as const,
  mine: ['account', 'complaints'] as const, one: (id: string) => ['account', 'complaints', id] as const,
};

export const getMeta = () => get<ComplaintMeta>('/complaints/meta');
export const getTransparency = () => get<Transparency>('/complaints/transparency');
export interface NewComplaint { category: string; subject: string; body: string; productSlug?: string; lenderId?: string; applicationId?: string }
export const fileAnonymous = (b: NewComplaint & { phone: string; consent: true }) => post<ComplaintSummary>('/complaints', b);
export const fileMine = (b: NewComplaint) => post<ComplaintSummary>('/me/complaints', b);
export const trackAnonymous = (b: { reference: string; phone: string }) => post<ComplaintDetail>('/complaints/track', b);

export const listMine = () => get<ComplaintSummary[]>('/me/complaints');
export const getMine = (id: string) => get<ComplaintDetail>(`/me/complaints/${encodeURIComponent(id)}`);
export const sendMessage = (id: string, body: string) => post(`/me/complaints/${encodeURIComponent(id)}/messages`, { body });
export const reopen = (id: string, reason: string) => post(`/me/complaints/${encodeURIComponent(id)}/reopen`, { reason });
export const escalate = (id: string, reason: string) => post(`/me/complaints/${encodeURIComponent(id)}/escalate`, { reason });
export const rate = (id: string, rating: number) => post(`/me/complaints/${encodeURIComponent(id)}/rating`, { rating });

// staff
export interface AdminComplaintRow extends ComplaintSummary { severity: number; channel: string; assignedUserId: string | null; escalatedAt: string | null; anonymous: boolean }
export interface AdminComplaintDetail extends AdminComplaintRow {
  body: string; acknowledgedAt: string | null; hasContact: boolean; allowedTransitions: string[];
  timeline: { id: string; type: string; fromStatus: string | null; toStatus: string | null; actor: string; customerVisible: boolean; note: string | null; at: string }[];
}
export interface QueueSummary { open: number; unassigned: number; breached: number; escalated: number }
export const adminKey = { list: ['crm', 'complaints'] as const, one: (id: string) => ['crm', 'complaints', id] as const, summary: ['crm', 'complaints', 'summary'] as const };
export const adminSummary = () => get<QueueSummary>('/admin/complaints/summary');
export const adminDetail = (id: string) => get<AdminComplaintDetail>(`/admin/complaints/${encodeURIComponent(id)}`);
export const adminAssign = (id: string) => post(`/admin/complaints/${encodeURIComponent(id)}/assign`, {});
export const adminStatus = (id: string, to: string, resolution?: string) => post(`/admin/complaints/${encodeURIComponent(id)}/status`, { to, resolution });
export const adminNote = (id: string, body: string, customerVisible: boolean) => post(`/admin/complaints/${encodeURIComponent(id)}/notes`, { body, customerVisible });
export const adminEscalate = (id: string, reason: string) => post(`/admin/complaints/${encodeURIComponent(id)}/escalate`, { reason });
export const adminReveal = (id: string) => post<{ phone: string }>(`/admin/complaints/${encodeURIComponent(id)}/reveal-contact`);
