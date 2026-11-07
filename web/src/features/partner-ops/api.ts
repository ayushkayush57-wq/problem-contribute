import { get, page, post, put } from '@/lib/api/client';
import type { ApiKey, FeedRun, Invoice, InvoiceDetail, NewApiKey, Recon, StatementRow, TeamMember } from '@/features/partner-portal/types';

export interface OpsPartner { id: string; publicId: string; name: string; type: string; users: number; activeKeys: number; sla: { firstResponseHours: number | null; decisionHours: number | null } | null }
export interface SlaPolicy { firstResponseHours: number | null; decisionHours: number | null; dailyLeadCap: number | null; monthlyLeadCap: number | null }

export const qk = {
  partners: ['ops', 'partners'] as const, sla: (id: string) => ['ops', 'sla', id] as const, users: (id: string) => ['ops', 'users', id] as const,
  keys: (p: object) => ['ops', 'keys', p] as const, feeds: (p: object) => ['ops', 'feeds', p] as const, feed: (id: string) => ['ops', 'feed', id] as const,
  invoices: (p: object) => ['ops', 'invoices', p] as const, invoice: (id: string) => ['ops', 'invoice', id] as const,
  statements: (p: object) => ['ops', 'statements', p] as const, recon: (id: string) => ['ops', 'recon', id] as const,
};

export const fetchPartners = () => get<OpsPartner[]>('/admin/partner-ops/partners');
export const fetchSla = (id: string) => get<SlaPolicy | null>(`/admin/partner-ops/partners/${id}/sla`);
export const saveSla = (id: string, body: SlaPolicy) => put<SlaPolicy>(`/admin/partner-ops/partners/${id}/sla`, body);

export const fetchUsers = (id: string) => get<TeamMember[]>(`/admin/partners/${id}/users`);
export const createUser = (id: string, body: { email: string; fullName: string; role: string }) => post<{ id: string }>(`/admin/partners/${id}/users`, body);
export const setUserDisabled = (id: string, memberId: string, disabled: boolean) => post<{ ok: boolean }>(`/admin/partners/${id}/users/${memberId}/${disabled ? 'disable' : 'enable'}`);
export const resendInvite = (id: string, memberId: string) => post<{ ok: boolean }>(`/admin/partners/${id}/users/${memberId}/resend-invite`);

export const fetchKeys = (p: Record<string, unknown>) => get<ApiKey[]>('/admin/partner-ops/api-keys', p);
export const createKey = (body: { partnerId: string; name: string; scopes: string[] }) => post<NewApiKey>('/admin/partner-ops/api-keys', body);
export const revokeKey = (id: string) => post<{ ok: boolean }>(`/admin/partner-ops/api-keys/${id}/revoke`);

export const fetchFeeds = (p: Record<string, unknown>) => page<FeedRun>('/admin/partner-ops/feeds', p);
export const applyFeed = (id: string) => post<{ slabsCreated: number }>(`/admin/partner-ops/feeds/${id}/apply`);
export const rejectFeed = (id: string, note: string) => post<{ ok: boolean }>(`/admin/partner-ops/feeds/${id}/reject`, { note });

export const fetchInvoices = (p: Record<string, unknown>) => page<Invoice>('/admin/partner-ops/invoices', p);
export const fetchInvoice = (id: string) => get<InvoiceDetail>(`/admin/partner-ops/invoices/${id}`);
export const generateInvoice = (body: { partnerId: string; period: string }) => post<Invoice & { warnings: string[] }>('/admin/partner-ops/invoices/generate', body);
export const requestIssue = (id: string) => post<{ approvalId: string; status: string }>(`/admin/partner-ops/invoices/${id}/request-issue`);
export const moveInvoice = (id: string, to: 'PAID' | 'VOID' | 'DISPUTED') => post<{ ok: boolean }>(`/admin/partner-ops/invoices/${id}/status`, { to });

export const fetchStatements = (p: Record<string, unknown>) => page<StatementRow>('/admin/partner-ops/statements', p);
export const fetchRecon = (id: string) => get<Recon>(`/admin/partner-ops/statements/${id}`);
export const resolveStatement = (id: string, note: string) => post<{ ok: boolean }>(`/admin/partner-ops/statements/${id}/resolve`, { note });
