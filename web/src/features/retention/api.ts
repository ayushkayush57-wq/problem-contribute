import { del, get, http, patch, post, put } from '@/lib/api/client';
import type {
  CallOutcome, CallResult, ClaimGuide, DupGroup, DupGroupDetail, FraudSummary, Loan, LoanInput, Policy, PolicyInput, PolicySuggestion, QueueMeta,
  ReminderChannel, ReminderKind, ReminderRow, ReminderRule, RiskSignal, WorkItem, Workspace,
} from './types';

export const rk = {
  policies: ['retention', 'policies'] as const, policy: (id: string) => ['retention', 'policies', id] as const, suggestions: ['retention', 'suggestions'] as const,
  loans: ['retention', 'loans'] as const, rules: ['retention', 'rules'] as const, reminders: ['retention', 'reminders'] as const, guides: ['retention', 'guides'] as const,
  queue: ['advisor', 'queue'] as const, workspace: (id: string) => ['advisor', 'lead', id] as const,
  signals: ['fraud', 'signals'] as const, summary: ['fraud', 'summary'] as const, groups: ['fraud', 'groups'] as const, group: (id: string) => ['fraud', 'groups', id] as const,
};

// customer
export const listPolicies = () => get<Policy[]>('/me/policies');
export const getPolicy = (id: string) => get<Policy>(`/me/policies/${encodeURIComponent(id)}`);
export const policySuggestions = () => get<PolicySuggestion[]>('/me/policies/suggestions');
export const createPolicy = (b: PolicyInput) => post<Policy>('/me/policies', b);
export const updatePolicy = (id: string, b: Partial<PolicyInput> & { status?: string }) => patch<Policy>(`/me/policies/${encodeURIComponent(id)}`, b);
export const deletePolicy = (id: string) => del(`/me/policies/${encodeURIComponent(id)}`);
export const claimGuides = () => get<ClaimGuide[]>('/me/claim-guides');
export const listLoans = () => get<Loan[]>('/me/loans');
export const createLoan = (b: LoanInput) => post<Loan>('/me/loans', b);
export const updateLoan = (id: string, b: Partial<LoanInput> & { status?: string }) => patch<Loan>(`/me/loans/${encodeURIComponent(id)}`, b);
export const deleteLoan = (id: string) => del(`/me/loans/${encodeURIComponent(id)}`);
export const getRules = () => get<ReminderRule[]>('/me/reminder-rules');
export const putRule = (kind: ReminderKind, b: { leadDays?: number[]; channels?: ReminderChannel[]; active?: boolean }) => put<ReminderRule[]>(`/me/reminder-rules/${kind}`, b);
export const listReminders = () => get<ReminderRow[]>('/me/reminders');
export const muteSubject = (b: { subjectType: 'policy' | 'loan' | 'vault_document'; subjectId: string; muted: boolean }) => post<{ muted: boolean }>('/me/reminders/mute', b);
export const skipReminder = (id: string) => post(`/me/reminders/${id}/skip`);

// advisor
export async function getQueue(p: { kind: string; scope: string; page: number }) {
  const r = await http.get<{ data: WorkItem[]; meta: QueueMeta }>('/admin/advisor/queue', { params: { kind: p.kind, scope: p.scope, page: p.page, pageSize: 25 } });
  return { items: r.data.data, meta: r.data.meta };
}
export const getWorkspace = (leadId: string) => get<Workspace>(`/admin/advisor/leads/${leadId}`);
export const logCall = (leadId: string, b: { outcome: CallOutcome; body?: string; nextAction?: string; nextActionAt?: string; durationSec?: number; callbackId?: string }) =>
  post<CallResult>(`/admin/advisor/leads/${leadId}/calls`, b);
export const setActionStatus = (id: string, status: 'DONE' | 'CANCELLED') => post(`/admin/advisor/next-actions/${id}/status`, { status });
export const revealLead = (leadId: string) => post<{ phone: string; email: string | null }>(`/admin/leads/${leadId}/reveal-contact`);

// fraud
export async function getSignals(p: { status: string; kind: string; minScore: string; page: number }) {
  const r = await http.get<{ data: RiskSignal[]; meta: { page: number; pageSize: number; total: number } }>('/admin/fraud/signals', {
    params: { status: p.status, ...(p.kind ? { kind: p.kind } : {}), ...(p.minScore ? { minScore: p.minScore } : {}), page: p.page, pageSize: 25 },
  });
  return { items: r.data.data, ...r.data.meta };
}
export const getFraudSummary = () => get<FraudSummary>('/admin/fraud/summary');
export const reviewSignal = (id: string, b: { decision: 'CONFIRMED_FRAUD' | 'FALSE_POSITIVE'; note?: string }) => post(`/admin/fraud/signals/${id}/review`, b);
export async function getGroups(p: { status: string; page: number }) {
  const r = await http.get<{ data: DupGroup[]; meta: { page: number; pageSize: number; total: number } }>('/admin/fraud/groups', { params: { status: p.status, page: p.page, pageSize: 25 } });
  return { items: r.data.data, ...r.data.meta };
}
export const getGroup = (id: string) => get<DupGroupDetail>(`/admin/fraud/groups/${id}`);
export const resolveGroup = (id: string, b: { status: 'CONFIRMED' | 'DISMISSED'; primaryLeadId?: string; note?: string }) => post(`/admin/fraud/groups/${id}/resolve`, b);
