import { get, post, put } from '@/lib/api/client';

export interface FunnelStep { step: string; sessions: number; events: number; pctOfFirst: number | null; pctOfPrevious: number | null }
export interface Split { key: string; counts: Record<string, number> }
export interface Funnel {
  range: { from: string; to: string }; steps: FunnelStep[]; dropOff: { from: string; to: string; lost: number; dropPct: number | null }[];
  bySource: Split[]; byCategory: Split[]; byDay: { day: string; counts: Record<string, number> }[]; definitions: Record<string, string>;
}
export interface Top { lenders: Split[]; products: Split[] }
export interface Quality { partner: string; received: number; accepted: number; sanctioned: number; disbursed: number; rejected: number; acceptancePct: number | null; sanctionPct: number | null; rejectionPct: number | null }
export interface Variant { key: string; weightBps: number }
export interface Experiment { id: string; key: string; name: string | null; status: 'DRAFT' | 'RUNNING' | 'PAUSED' | 'COMPLETED'; variants: Variant[]; createdAt: string }
export interface Results {
  key: string; status: string; goal: string; totalAssigned: number; sampleRatioMismatch: boolean; chiSquare: number; guardrails: string[];
  variants: { variant: string; weightBps: number; assigned: number; expected: number; exposed: number; converted: number; conversionPct: number | null }[];
}

export const qk = {
  funnel: (p: object) => ['analytics', 'funnel', p] as const, top: (p: object) => ['analytics', 'top', p] as const, quality: (p: object) => ['analytics', 'quality', p] as const,
  experiments: ['experiments'] as const, results: (k: string, g: string) => ['experiments', k, 'results', g] as const,
};
export const fetchFunnel = (p: Record<string, unknown>) => get<Funnel>('/admin/analytics/funnel', p);
export const fetchTop = (p: Record<string, unknown>) => get<Top>('/admin/analytics/top', p);
export const fetchQuality = (p: Record<string, unknown>) => get<Quality[]>('/admin/analytics/lead-quality', p);
export const fetchExperiments = () => get<Experiment[]>('/admin/experiments');
export const createExperiment = (body: { key: string; name?: string; variants: Variant[] }) => post<Experiment>('/admin/experiments', body);
export const updateExperiment = (key: string, body: { name?: string; variants?: Variant[] }) => put<Experiment>(`/admin/experiments/${key}`, body);
export const setExperimentStatus = (key: string, status: string) => post<Experiment>(`/admin/experiments/${key}/status`, { status });
export const fetchResults = (key: string, goal: string) => get<Results>(`/admin/experiments/${key}/results`, { goal });
