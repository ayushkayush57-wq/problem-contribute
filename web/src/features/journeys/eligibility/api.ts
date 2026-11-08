import { get, post, patch } from '@/lib/api/client';
import type { ConsentChoice, DraftView, EligibilityResult, StartResult } from './types';

export const eligKeys = {
  result: (id: string, token: string | null) => ['elig', 'result', id, token ?? ''] as const,
  mine: (id: string) => ['elig', 'mine', id] as const,
  list: ['elig', 'list'] as const,
  consent: (purpose: string) => ['elig', 'consent', purpose] as const,
  draft: (id: string) => ['elig', 'draft', id] as const,
};

/** Public: computes and stores a result. No login or OTP needed; returns an access token for this result only. */
export const evaluate = (profile: Record<string, unknown>, consents: ConsentChoice[]) =>
  post<EligibilityResult>('/eligibility', { profile, consents });

/** Public read with the result's access token (header, never in the URL of the API call). */
export const fetchResult = (id: string, token: string) =>
  get<EligibilityResult>(`/eligibility/${encodeURIComponent(id)}`, undefined, { headers: { 'X-Eligibility-Token': token } });

export const fetchMine = (id: string) => get<EligibilityResult>(`/me/eligibility/${encodeURIComponent(id)}`);

export const claim = (id: string, token: string, consents: ConsentChoice[]) =>
  post<EligibilityResult>(`/me/eligibility/${encodeURIComponent(id)}/claim`, { token, consents });

export const startApplication = (body: { eligibilityId: string; productSlug: string; consents: ConsentChoice[]; clickId?: string; landingPage?: string }) =>
  post<StartResult>('/me/applications/start', body);

export const resumeDraft = (token: string) => post<DraftView>('/me/application-drafts/resume', { token });
export const fetchDraft = (id: string) => get<DraftView>(`/me/application-drafts/${encodeURIComponent(id)}`);
export const saveDraft = (id: string, body: { stage?: string; data?: Record<string, unknown> }) => patch<DraftView>(`/me/application-drafts/${encodeURIComponent(id)}`, body);

export interface ConsentCurrent { purpose: string; version: number; text: string; effectiveAt: string }
export const fetchConsent = (purpose: string) => get<ConsentCurrent | null>(`/consent/${purpose}/current`);
