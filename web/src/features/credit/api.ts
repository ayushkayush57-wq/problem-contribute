import { del, get, post } from '@/lib/api/client';
import type { AlertRow, ConsentState, CreditReportView, Guide, HistoryPoint, Plan, SimAction, SimResult } from './types';

export const cq = {
  consent: ['credit', 'consent'] as const,
  report: ['credit', 'report'] as const,
  history: ['credit', 'history'] as const,
  plan: ['credit', 'plan'] as const,
  alerts: ['credit', 'alerts'] as const,
  guide: ['credit', 'guide'] as const,
};

export const getConsentState = () => get<ConsentState>('/me/credit/consent');
export const setCreditConsent = (b: { granted: boolean; version: number }) => post<{ active: boolean; declined: boolean }>('/me/credit/consent', b);
export const withdrawCreditConsent = () => del<{ active: boolean; dataDeleted: boolean; retentionDays: number }>('/me/credit/consent');
export const pullReport = (b: { pan: string; dob: string; name?: string }) => post<CreditReportView>('/me/credit/report', b);
export const getReport = () => get<CreditReportView>('/me/credit/report');
export const getHistory = () => get<HistoryPoint[]>('/me/credit/history');
export const getPlan = () => get<Plan>('/me/credit/plan');
export const simulate = (actions: SimAction[]) => post<SimResult>('/me/credit/simulate', { actions });
export const scheduleReminder = (actionId: string, inDays: number) => post<{ actionId: string; remindAt: string }>(`/me/credit/plan/${encodeURIComponent(actionId)}/reminder`, { inDays });
export const getAlerts = () => get<AlertRow[]>('/me/credit/alerts');
export const readAlert = (id: string) => post(`/me/credit/alerts/${id}/read`);
export const getGuide = () => get<Guide>('/credit/guide');
