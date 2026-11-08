import { get, page, post } from '@/lib/api/client';

export interface ErasureStep { step: string; title?: string; status: string; counts?: Record<string, number>; reason?: string; at: string; error?: string; certificateId?: string }
export interface ErasureRun {
  id: string; privacyRequestId: string; customerPublicId: string; status: string; dryRun: boolean; steps: ErasureStep[];
  certificate: { id: string; digest: string; issuedAt: string } | null; startedAt: string | null; completedAt: string | null; error: string | null; createdAt: string;
  approval: { id: string; status: string } | null;
}
export interface DeletionRequest { id: string; type: string; status: string; dueAt: string; customer: { publicId: string } }

export const keys = { runs: ['erasure', 'runs'] as const, requests: ['erasure', 'requests'] as const };
export const createRun = (privacyRequestId: string, dryRun: boolean) => post<ErasureRun>('/admin/erasure-runs', { privacyRequestId, dryRun });
export const requestApproval = (id: string) => post<{ approvalId: string; status: string }>(`/admin/erasure-runs/${id}/request-approval`);
export const executeRun = (id: string) => post<ErasureRun>(`/admin/erasure-runs/${id}/execute`);
export const getRun = (id: string) => get<ErasureRun>(`/admin/erasure-runs/${id}`);
export const listRuns = (params: Record<string, unknown>) => page<ErasureRun>('/admin/erasure-runs', params);
export const listOpenRequests = () => page<DeletionRequest>('/admin/privacy-requests', { status: 'IN_PROGRESS', pageSize: 100 });
export const listNewRequests = () => page<DeletionRequest>('/admin/privacy-requests', { status: 'OPEN', pageSize: 100 });
