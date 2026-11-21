import { get, http, patch, post } from '@/lib/api/client';

export type Family = 'loan' | 'insurance';
export const GROUPS = [
  'Identity',
  'Fees & rates',
  'What the product gives',
  'Eligibility & documents',
  'Verdict & USPs',
  'Questions',
  'Page & SEO',
  'Page body',
] as const;
export type Group = (typeof GROUPS)[number];
export interface GroupScore {
  filled: number;
  total: number;
  pct: number;
}

export interface CompletenessRow {
  id: string;
  slug: string;
  name: string;
  status: string;
  isSample: boolean;
  category: { key: string; name: string };
  provider: string;
  pct: number;
  filled: number;
  total: number;
  byGroup: Record<Group, GroupScore>;
  unsourced: number;
}
export interface CompletenessResult {
  data: CompletenessRow[];
  meta: {
    total: number;
    page: number;
    pageSize: number;
    catalogueAveragePct: number;
    productCount: number;
    categories: { key: string; name: string; products: number; averagePct: number }[];
  };
}
export interface SourceEntry {
  url?: string;
  fact?: string;
  year?: number;
  note?: string;
}
export interface FieldItem {
  key: string;
  provenanceKey: string;
  label: string;
  group: Group;
  sheet: 'copy' | 'structured';
  type: string;
  scored: boolean;
  filled: boolean;
  value: string;
  regulated: boolean;
  needsYear: boolean;
  sourced: boolean | null;
  source: SourceEntry | null;
  example: string;
  unit: string | null;
  options: { value: string; label: string }[] | null;
  zeroOk: boolean;
  editable: boolean;
  note: string | null;
}
export interface FieldsResult {
  product: {
    id: string;
    slug: string;
    name: string;
    status: string;
    version: number;
    isSample: boolean;
    category: { key: string; name: string; vertical: string };
    provider: string;
    editable: boolean;
  };
  score: { pct: number; filled: number; total: number; byGroup: Record<Group, GroupScore> };
  fields: FieldItem[];
}
export interface AuditFinding {
  rule: string;
  severity: 'error' | 'warning';
  productId: string;
  productName: string;
  slug: string;
  detail: string;
  fieldKey?: string;
}
export interface AuditResult {
  data: AuditFinding[];
  meta: {
    total: number;
    page: number;
    pageSize: number;
    summary: { rule: string; label: string; severity: string; count: number }[];
  };
}
export interface ChangeEntry {
  id: string;
  at: string;
  by: string | null;
  product: { id: string; name: string; slug: string } | null;
  change: {
    key: string;
    label: string;
    before: string;
    after: string;
    source: SourceEntry | null;
    version: number;
  } | null;
}
export interface ImportReport {
  dryRun: boolean;
  applied: boolean;
  rowsRead: number;
  products: number;
  changes: number;
  errors: { sheet: string; row: number; column: string; slug: string; problem: string }[];
  preview: { slug: string; key: string; label: string; before: string; after: string }[];
}
export interface Impact {
  key: string;
  label: string;
  visible: boolean;
  pages: { url: string; reason: string }[];
  reasons: string[];
}

const P = '/admin/product-data';
export const pdKey = {
  list: (p: object) => ['product-data', 'list', p] as const,
  fields: (id: string) => ['product-data', 'fields', id] as const,
  audit: (p: object) => ['product-data', 'audit', p] as const,
  changes: (p: object) => ['product-data', 'changes', p] as const,
};

const clean = (o: object) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== ''));
export const getCompleteness = async (params: object) =>
  (await http.get<CompletenessResult>(`${P}/completeness`, { params: clean(params) })).data;
export const getFields = (id: string) => get<FieldsResult>(`${P}/products/${id}/fields`);
export const setField = (
  id: string,
  body: { key: string; value: string | null; source?: SourceEntry; expectedVersion?: number },
) => patch<FieldsResult>(`${P}/products/${id}/field`, body);
export const getImpact = async (id: string, key: string) =>
  (await http.get<{ data: Impact }>(`${P}/products/${id}/impact`, { params: { key } })).data.data;
export const getAudit = async (params: object) =>
  (await http.get<AuditResult>(`${P}/audit`, { params: clean(params) })).data;
export const getChanges = async (params: object) =>
  (
    await http.get<{
      data: ChangeEntry[];
      meta: { total: number; page: number; pageSize: number };
    }>(`${P}/changes`, { params: clean(params) })
  ).data;
export const revise = (id: string) => post(`/admin/products/${id}/revise`);

export async function downloadTemplate(category: string, withData: boolean) {
  const r = await http.get<Blob>(`${P}/workbook/template`, {
    params: { category, withData: String(withData) },
    responseType: 'blob',
  });
  const url = URL.createObjectURL(r.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = `product-data-${category}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
export async function importWorkbook(file: File, dryRun: boolean): Promise<ImportReport> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('dryRun', String(dryRun));
  return (await http.post<{ data: ImportReport }>(`${P}/workbook/import`, fd, { timeout: 120_000 }))
    .data.data;
}
