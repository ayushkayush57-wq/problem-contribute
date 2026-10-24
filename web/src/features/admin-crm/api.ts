import { get, http, page, post, put, del, patch } from '@/lib/api/client';
import type * as T from './types';

const q = {
  lead: (id: string) => ['crm', 'lead', id] as const,
  workflow: (v: string) => ['crm', 'workflow', v] as const,
};
export const keys = {
  ...q,
  leads: ['crm', 'leads'] as const, followups: ['crm', 'followups'] as const, apps: ['crm', 'apps'] as const, app: (id: string) => ['crm', 'app', id] as const,
  tickets: ['crm', 'tickets'] as const, ticket: (id: string) => ['crm', 'ticket', id] as const, teams: ['crm', 'teams'] as const, rules: ['crm', 'rules'] as const,
  settings: ['crm', 'settings'] as const, flags: ['crm', 'flags'] as const, users: ['crm', 'users'] as const, roles: ['crm', 'roles'] as const, privacy: ['crm', 'privacy'] as const,
  templates: ['crm', 'templates'] as const,
};

export const dashboardSummary = (p: Record<string, string>) => get<T.Obj>('/admin/dashboard/summary', p);
export const listReports = () => get<string[]>('/admin/reports');
export const getReport = (name: string, p: Record<string, string>) => get<T.Obj>(`/admin/reports/${name}`, p);

export const getLead = (id: string) => get<T.LeadDetail>(`/admin/leads/${id}`);
export const getWorkflow = (v: string) => get<T.Obj[]>(`/admin/lead-workflow/${v}`) as Promise<{ from: string; to: string }[]>;
export const putWorkflow = (v: string, transitions: { from: string; to: string }[]) => put(`/admin/lead-workflow/${v}`, { transitions });
export const leadAction = (id: string, path: string, body?: unknown) => post(`/admin/leads/${id}/${path}`, body);
export const partnerOptions = (id: string) => get<T.PartnerOption[]>(`/admin/leads/${id}/partner-options`);
export const revealContact = (id: string) => post<{ phone: string; email: string | null }>(`/admin/leads/${id}/reveal-contact`);
export const bulkLeads = (body: { action: 'assign' | 'status'; leadIds: string[]; userId?: string; to?: string; reason?: string }) => post<T.BulkResult[]>('/admin/leads/bulk', body);
export const myFollowups = (due: boolean) => get<T.MyFollowup[]>('/admin/followups/mine', due ? { due: 'true' } : undefined);
export const completeFollowup = (id: string) => post(`/admin/followups/${id}/complete`);

export const getApp = (id: string) => get<T.AppDetail>(`/admin/applications/${id}`);
export const appAction = (id: string, path: string, body?: unknown) => post(`/admin/applications/${id}/${path}`, body);
export const docDownloadUrl = (id: string, docId: string) => get<{ url: string; expiresInSeconds: number }>(`/admin/applications/${id}/documents/${docId}/download-url`);

export const getTicket = (id: string) => get<T.TicketDetail>(`/admin/tickets/${id}`);
export const ticketAction = (id: string, path: string, body?: unknown) => post(`/admin/tickets/${id}/${path}`, body);

export const privacyAction = (id: string, path: string, body?: unknown) => post(`/admin/privacy-requests/${id}/${path}`, body);
export const privacyExport = (id: string) => get<T.Obj>(`/admin/privacy-requests/${id}/export`);

export const getTeams = () => get<T.Team[]>('/admin/teams');
export const createTeam = (name: string) => post('/admin/teams', { name });
export const setMember = (teamId: string, userId: string, body: { active: boolean; maxOpenLeads?: number }) => put(`/admin/teams/${teamId}/members/${userId}`, body);
export const getRules = () => get<T.RoutingRule[]>('/admin/routing-rules');
export const upsertRule = (body: Omit<T.RoutingRule, 'id' | 'createdAt'> & { id?: string }) => post('/admin/routing-rules', body);

export const getTemplates = () => get<T.NotifTemplate[]>('/admin/notification-templates');
export const putTemplate = (key: string, channel: string, body: unknown) => put(`/admin/notification-templates/${key}/${channel}`, body);

export const integrationHealth = () => get<T.IntegrationHealth[]>('/admin/integrations/health');
export const systemStatus = () => get<T.SystemStatus>('/admin/system/status');

export const getSettings = () => get<T.Setting[]>('/admin/settings');
/** Uses raw axios so the HTTP status (202 = sent for approval) is visible. */
export async function putSetting(key: string, value: unknown) {
  const r = await http.put(`/admin/settings/${key}`, { value });
  return { status: r.status, body: r.data as unknown };
}
export const getFlags = () => get<T.Flag[]>('/admin/feature-flags');
export const putFlag = (key: string, body: { enabled: boolean; description?: string }) => put(`/admin/feature-flags/${key}`, body);

export const getRoles = () => get<T.Role[]>('/admin/roles');
export const getPermissions = () => get<T.Permission[]>('/admin/permissions');
export const createRole = (b: { key: string; name: string; permissions: string[] }) => post('/admin/roles', b);
export const updateRole = (id: string, b: { name: string; permissions: string[] }) => put(`/admin/roles/${id}`, b);
export const deleteRole = (id: string) => del(`/admin/roles/${id}`);
export const createUser = (b: { email: string; fullName: string; password: string; roleIds: string[] }) => post('/admin/users', b);
export const disableUser = (id: string) => patch(`/admin/users/${id}/disable`);
export const assignRole = (id: string, roleId: string) => post(`/admin/users/${id}/roles`, { roleId });
export const resetMfa = (id: string) => post(`/admin/users/${id}/reset-mfa`);

export interface AuditPageResult { items: T.AuditEntry[]; nextCursor: string | null }
export async function auditPage(p: Record<string, string>): Promise<AuditPageResult> {
  const params = Object.fromEntries(Object.entries(p).filter(([, v]) => v));
  const r = (await http.get<{ data: T.AuditEntry[]; meta?: { nextCursor?: string | null } }>('/admin/audit-logs', { params })).data;
  return { items: r.data, nextCursor: r.meta?.nextCursor ?? null };
}
export async function verifyAudit() { return (await http.get<{ ok: boolean; brokenAtId: string | null; checked: number }>('/admin/audit-logs/verify')).data; }
export { page };
