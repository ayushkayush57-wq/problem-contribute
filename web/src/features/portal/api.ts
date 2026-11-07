import { del, get, http, page, post, put } from '@/lib/api/client';
import type { Balance, ContentSubmission, LeadRow, NotificationPref, Payout, PayoutProfile, PortalCampaign, PortalCommission, PortalMe, Summary, TicketDetail, TicketSummary, TrackingLink } from './types';

const NO_REFRESH = { skipAuthRefresh: true } as never;
export const qk = {
  me: ['portal', 'me'] as const, balance: ['portal', 'balance'] as const, campaigns: ['portal', 'campaigns'] as const,
  summary: (p: object) => ['portal', 'summary', p] as const, leads: (p: object) => ['portal', 'leads', p] as const,
  links: ['portal', 'links'] as const, commissions: ['portal', 'commissions'] as const, payouts: ['portal', 'payouts'] as const,
  profile: ['portal', 'payout-profile'] as const, prefs: ['account', 'notification-preferences'] as const,
  postback: ['portal', 'postback'] as const, postbackLog: ['portal', 'postback', 'log'] as const, creatives: ['portal', 'creatives'] as const, timeseries: (p: object) => ['portal', 'timeseries', p] as const,
  tickets: ['portal', 'tickets'] as const, ticket: (id: string) => ['portal', 'tickets', id] as const, sessionContent: ['portal', 'session-content'] as const,
};

export const fetchTerms = () => get<{ version: string; note: string }>('/portal/terms');
export const registerPublisher = (body: unknown) => post<{ publicId: string; status: string }>('/portal/register', body, NO_REFRESH);
export const requestReset = (email: string) => post<{ message: string }>('/auth/password-reset/request', { email }, NO_REFRESH);
export const confirmReset = (token: string, newPassword: string) => post('/auth/password-reset/confirm', { token, newPassword }, NO_REFRESH);

export const fetchMe = () => get<PortalMe>('/portal/me');
export const fetchBalance = () => get<Balance>('/portal/balance');
export const fetchSummary = (p: { from: string; to: string; campaignId?: string }) => get<Summary>('/portal/reports/summary', p);
export const fetchLeads = (p: { from: string; to: string; campaignId?: string }) => get<LeadRow[]>('/portal/reports/leads', p);
export const fetchCampaigns = () => get<PortalCampaign[]>('/portal/campaigns');
export const applyToCampaign = (id: string, pitch?: string) => post<{ id: string; status: string }>(`/portal/campaigns/${id}/apply`, pitch?.trim() ? { pitch: pitch.trim() } : {});
export const submitContent = (participationId: string, body: { kind: string; contentRef: string; disclosureIncluded: boolean }) => post<ContentSubmission>(`/portal/participations/${participationId}/content`, body);
export const setPublishedUrl = (id: string, url: string) => post<ContentSubmission>(`/portal/content/${id}/published-url`, { url });

export const fetchLinks = () => get<TrackingLink[]>('/portal/links');
export const createLink = (body: unknown) => post<TrackingLink>('/portal/links', body);
export const revokeLink = (id: string) => del<{ ok: boolean }>(`/portal/links/${id}`);
/** QR is raw SVG text behind Bearer auth: fetched via http so the auth header and refresh apply. */
export async function fetchQrSvg(id: string): Promise<string> {
  const r = await http.get<string>(`/portal/links/${id}/qr`, { responseType: 'text', transformResponse: [(d: unknown) => d], headers: { Accept: 'image/svg+xml' } });
  const text = String(r.data);
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) throw new Error('Unexpected QR response');
  return text;
}

export const fetchCommissions = (p: object) => page<PortalCommission>('/portal/commissions', p);
export const fetchPayoutProfile = () => get<PayoutProfile | null>('/portal/payout-profile');
export const savePayoutProfile = (body: unknown) => post<PayoutProfile>('/portal/payout-profile', body, NO_REFRESH);
export const requestPayout = () => post<{ id: string; amountMinor: string; status: string }>('/portal/payouts');
export const fetchPayouts = () => get<Payout[]>('/portal/payouts');
export const cancelPayout = (publicId: string) => post<{ ok: boolean }>(`/portal/payouts/${publicId}/cancel`);

export async function fetchPrefs(): Promise<{ rows: NotificationPref[]; note: string }> {
  const r = (await http.get<{ data: NotificationPref[]; note?: string }>('/account/notification-preferences')).data;
  return { rows: r.data, note: r.note ?? 'Security messages are always delivered and cannot be switched off.' };
}
export const savePref = (p: NotificationPref) => put('/account/notification-preferences', p);

export const changePassword = (currentPassword: string, newPassword: string) => post('/auth/change-password', { currentPassword, newPassword }, NO_REFRESH);
export const logoutAll = () => post('/auth/logout-all');

export const fetchTickets = () => get<TicketSummary[]>('/portal/tickets');
export const fetchTicket = (id: string) => get<TicketDetail>(`/portal/tickets/${id}`);
export const createTicket = (body: unknown) => post<{ id: string; status: string }>('/portal/tickets', body);
export const replyTicket = (id: string, body: string) => post(`/portal/tickets/${id}/messages`, { body });

// ---- E13 extensions: postbacks, daily series, creatives ----
export interface PostbackConfig { url: string; method: 'GET' | 'POST'; enabled: boolean; hasSecret: boolean }
export interface PostbackDelivery { id: string; conversion: string; type: string; result: string | null; detail: { attempts?: number; httpStatus?: number | null; error?: string }; at: string }
export const fetchPostback = () => get<{ config: PostbackConfig | null; macros: string[]; signing: string }>('/portal/postback');
export const savePostback = (body: { url: string; method: 'GET' | 'POST'; enabled: boolean; rotateSecret?: boolean }) => put<PostbackConfig & { secret?: string }>('/portal/postback', body, NO_REFRESH);
export const fetchDeliveries = () => page<PostbackDelivery>('/portal/postback/deliveries', { pageSize: 50 });
export const retryDelivery = (id: string) => post<{ ok: boolean }>(`/portal/postback/deliveries/${id}/retry`);
export const fetchTimeseries = (p: { from: string; to: string }) => get<{ points: { day: string; clicks: number; leads: number; conversions: number }[] }>('/portal/reports/timeseries', p);
export const fetchCreatives = () => get<{ id: string; kind: string; title: string; ref: string; campaign: { id: string; code: string; name: string } }[]>('/portal/creatives');
