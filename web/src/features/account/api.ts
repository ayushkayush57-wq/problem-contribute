import { del, get, http, patch, post, put, type Envelope } from '@/lib/api/client';
import type { MyApplicationSummary } from './types-cx';
import type { Me, MyLead, NotifPref, PrivacyRequest, PrivacyType, SavedProductRef, TicketCategory, TicketDetail, TicketRow, UserConsent } from './types';

export const acc = {
  me: ['account', 'me'] as const, consents: ['account', 'consents'] as const, privacy: ['account', 'privacy'] as const,
  saved: ['account', 'saved'] as const, leads: ['account', 'leads'] as const, apps: ['account', 'apps'] as const,
  notif: ['account', 'notif'] as const, tickets: ['account', 'tickets'] as const, ticket: (id: string) => ['account', 'tickets', id] as const,
  product: (slug: string) => ['account', 'product', slug] as const, consentCurrent: (p: string) => ['account', 'consent-current', p] as const,
};

export const getMe = () => get<Me>('/me');
export const updateMe = (b: { fullName?: string; city?: string; email?: string }) => patch<Me>('/me', b);
export const getConsents = () => get<UserConsent[]>('/me/consents');
export const setConsent = (b: { purpose: string; granted: boolean; version: number }) => post<{ purpose: string; granted: boolean; version: number }>('/me/consents', b);
export const getCurrentConsent = (purpose: string) => get<{ purpose: string; version: number; text: string; effectiveAt: string } | null>(`/consent/${purpose}/current`);
export const getPrivacyRequests = () => get<PrivacyRequest[]>('/me/privacy-requests');
export const createPrivacyRequest = (b: { type: PrivacyType; details?: string }) => post<{ id: string; type: PrivacyType; status: string; dueAt: string }>('/me/privacy-requests', b);
export const getSaved = () => get<SavedProductRef[]>('/me/saved-products');
export const unsave = (slug: string) => del(`/me/saved-products/${encodeURIComponent(slug)}`);
export interface SavedProductCard { slug: string; name: string; summary: string | null; category: { key: string; name: string; vertical: 'LOAN' | 'INSURANCE' | 'OTHER' }; provider: { name: string; logoUrl?: string | null }; loan?: { minRateBps: number | null; maxAmountMinor: string | null } }
export const getProductCard = (slug: string) => get<SavedProductCard>(`/products/${encodeURIComponent(slug)}`);
export const getMyLeads = () => get<MyLead[]>('/me/leads');
export const getMyApplications = () => get<MyApplicationSummary[]>('/me/applications');
export async function uploadDocument(appId: string, docType: string, file: File) {
  const fd = new FormData(); fd.append('file', file);
  const r = await http.post<Envelope<{ docType: string; status: string }>>(`/me/applications/${appId}/documents/${encodeURIComponent(docType)}`, fd, { timeout: 60_000 });
  return r.data.data;
}
export const fulfilRequest = (appId: string, reqId: string) => post(`/me/applications/${appId}/info-requests/${reqId}/fulfil`);
export const cancelApplication = (appId: string) => post(`/me/applications/${appId}/cancel`);

export async function getNotificationPrefs(): Promise<{ rows: NotifPref[]; note: string | null }> {
  const r = await http.get<{ data: NotifPref[]; note?: string }>('/account/notification-preferences');
  return { rows: r.data.data, note: r.data.note ?? null };
}
export const putNotificationPref = (b: NotifPref) => put('/account/notification-preferences', b);

export const listTickets = () => get<TicketRow[]>('/me/tickets');
export const getTicket = (id: string) => get<TicketDetail>(`/me/tickets/${id}`);
export const createTicket = (b: { subject: string; body: string; category?: TicketCategory; relatedRef?: string }) => post<{ id: string; status: string }>('/me/tickets', b);
export const replyTicket = (id: string, body: string) => post(`/me/tickets/${id}/messages`, { body });
export const logoutAll = () => post('/auth/logout-all');
