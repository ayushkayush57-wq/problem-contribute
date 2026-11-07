import { del, get, page, post, put } from '@/lib/api/client';

const A = '/admin/eligibility';

export type RuleStatus = 'DRAFT' | 'ACTIVE' | 'RETIRED';
export interface RuleVersion {
  id: string;
  productId: string;
  product: { id: string; name: string; slug: string; category: string };
  version: number;
  status: RuleStatus;
  note: string | null;
  rule: Record<string, unknown>;
  createdBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  effectiveFrom: string | null;
  createdAt: string;
  updatedAt: string;
  pendingApproval: { id: string; type: string } | null;
}
export interface RuleDiff {
  from: { id: string; version: number; status: RuleStatus };
  to: { id: string; version: number; status: RuleStatus };
  changes: { path: string; change: 'added' | 'removed' | 'changed'; before?: unknown; after?: unknown }[];
}
export interface SandboxResult {
  offer: {
    verdict: 'ELIGIBLE' | 'MAYBE' | 'NOT_ELIGIBLE';
    reasons: { code: string; message: string; passed: boolean; status: 'pass' | 'fail' | 'unknown' | 'near' }[];
    amount: { indicativeMinor: string | null; maxMinor: string | null; limitedBy: string } | null;
    emiMinor: string | null;
    tenureMonths: number | null;
    rate: { bps: number | null; label: string } | null;
    assumptions: string[];
  };
}
export interface ProductHit { id: string; name: string; slug: string; partner: { displayName: string }; category: { key: string } }

export const eligAdminKeys = {
  rules: ['admin', 'elig', 'rules'] as const,
  rule: (id: string) => ['admin', 'elig', 'rule', id] as const,
  versions: (productId: string) => ['admin', 'elig', 'versions', productId] as const,
  diff: (id: string, against: string) => ['admin', 'elig', 'diff', id, against] as const,
  products: ['admin', 'elig', 'products'] as const,
};

export const listRules = (params: object) => page<RuleVersion>(`${A}/rules`, params);
export const getRule = (id: string) => get<RuleVersion>(`${A}/rules/${id}`);
export const createRule = (productId: string, body: { rule?: unknown; note?: string; cloneFromId?: string }) => post<RuleVersion>(`${A}/products/${productId}/rules`, body);
export const updateRule = (id: string, body: { rule: unknown; note?: string }) => put<RuleVersion>(`${A}/rules/${id}`, body);
export const deleteRule = (id: string) => del<{ ok: boolean }>(`${A}/rules/${id}`);
export const submitRule = (id: string) => post<{ approvalId: string }>(`${A}/rules/${id}/submit`);
export const retireRule = (id: string) => post<{ approvalId: string }>(`${A}/rules/${id}/retire`);
export const diffRules = (id: string, against: string) => get<RuleDiff>(`${A}/rules/${id}/diff`, { against });
export const sandbox = (body: { rule: unknown; productId?: string; profile: Record<string, unknown> }) => post<SandboxResult>(`${A}/sandbox`, body);
export const searchProducts = (q: string) => page<ProductHit>('/admin/products', { q, pageSize: 8 });
