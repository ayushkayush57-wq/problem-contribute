import { get, http, page, post, put, patch, del } from '@/lib/api/client';
import type {
  Author, ContentPage, ContentRow, ExportJob, FaqItem, ImportHistoryEntry, ImportJob, ImportRow, Integration, MediaItem, Partner, PartnerContract, PartnerDetail, PartnerOffer,
  CategoryFieldSchema, InsurerStat, Product, ProductCategory, ProductRevision, ProductRow, Redirect, ServerReadiness, SignedUrl,
} from './types';

export const qk = {
  products: ['catalog', 'products'] as const,
  product: (id: string) => ['catalog', 'product', id] as const,
  revisions: (id: string) => ['catalog', 'product', id, 'revisions'] as const,
  categories: ['catalog', 'categories'] as const,
  partners: ['catalog', 'partners'] as const,
  fieldSchema: (categoryId: string) => ['catalog', 'field-schema', categoryId] as const,
  readiness: (id: string) => ['catalog', 'product', id, 'readiness'] as const,
  insurerStats: (partnerId: string) => ['catalog', 'partner', partnerId, 'insurer-stats'] as const,
  partner: (id: string) => ['catalog', 'partner', id] as const,
  imports: ['catalog', 'imports'] as const,
  importJob: (id: string) => ['catalog', 'import', id] as const,
  importHistory: (id: string) => ['catalog', 'import', id, 'history'] as const,
  importRows: (id: string) => ['catalog', 'import', id, 'rows'] as const,
  exports: ['catalog', 'exports'] as const,
  content: ['cms', 'content'] as const,
  contentItem: (id: string) => ['cms', 'content', id] as const,
  contentRevisions: (id: string) => ['cms', 'content', id, 'revisions'] as const,
  faqs: ['cms', 'faqs'] as const,
  authors: ['cms', 'authors'] as const,
  redirects: ['cms', 'redirects'] as const,
};

const A = '/admin';

/* products */
export const listProducts = (params: object) => page<ProductRow>(`${A}/products`, params);
export const getProduct = (id: string) => get<Product>(`${A}/products/${id}`);
export const getRevisions = (id: string) => get<ProductRevision[]>(`${A}/products/${id}/revisions`);
export const createProduct = (body: unknown) => post<Product>(`${A}/products`, body);
export const updateProduct = (id: string, body: unknown) => patch<Product>(`${A}/products/${id}`, body);
export const productAction = (id: string, action: 'submit' | 'publish' | 'revise' | 'enable' | 'disable' | 'archive' | 'duplicate', body?: unknown) => post<Product>(`${A}/products/${id}/${action}`, body);

export const getReadiness = (id: string) => get<ServerReadiness>(`${A}/products/${id}/readiness`);

/* categories */
export const getFieldSchema = (categoryId: string) => get<CategoryFieldSchema>(`${A}/product-categories/${categoryId}/field-schema`);
export const listCategories = () => get<ProductCategory[]>(`${A}/product-categories`);
export const createCategory = (body: unknown) => post<ProductCategory>(`${A}/product-categories`, body);
export const updateCategory = (id: string, body: unknown) => put<ProductCategory>(`${A}/product-categories/${id}`, body);

/* partners */
export const listPartners = (params: object) => page<Partner>(`${A}/partners`, params);
export const getPartner = (id: string) => get<PartnerDetail>(`${A}/partners/${id}`);
export const createPartner = (body: unknown) => post<Partner>(`${A}/partners`, body);
export const updatePartner = (id: string, body: unknown) => patch<Partner>(`${A}/partners/${id}`, body);
export const partnerAction = (id: string, action: 'submit-review' | 'approve' | 'reject' | 'suspend' | 'reinstate' | 'archive', body?: unknown) => post<Partner>(`${A}/partners/${id}/${action}`, body);
export const addContract = (id: string, body: unknown) => post<PartnerContract>(`${A}/partners/${id}/contracts`, body);
export const putIntegration = (id: string, kind: string, body: unknown) => put<Integration>(`${A}/partners/${id}/integrations/${encodeURIComponent(kind)}`, body);
export const activateIntegration = (id: string, kind: string) => post<Integration>(`${A}/partners/${id}/integrations/${encodeURIComponent(kind)}/activate`);
export const deactivateIntegration = (id: string, kind: string) => del<{ ok: boolean }>(`${A}/partners/${id}/integrations/${encodeURIComponent(kind)}/activate`);
export const putOffer = (id: string, productId: string, body: unknown) => put<PartnerOffer>(`${A}/partners/${id}/products/${productId}`, body);

/* insurer-level statistics (CSR with year and source) */
export const listInsurerStats = (partnerId: string) => get<InsurerStat[]>(`${A}/partners/${partnerId}/insurer-stats`);
export const upsertInsurerStat = (partnerId: string, body: unknown) => put<InsurerStat>(`${A}/partners/${partnerId}/insurer-stats`, body);
export const deleteInsurerStat = (id: string) => del<{ ok: boolean }>(`${A}/insurer-stats/${id}`);

/* imports */
export const getImportHistory = (id: string) => get<ImportHistoryEntry[]>(`${A}/imports/${id}/history`);
export const getImport = (id: string) => get<ImportJob>(`${A}/imports/${id}`);
export const listImportRows = (id: string, params: object) => page<ImportRow>(`${A}/imports/${id}/rows`, params);
export async function uploadImport(file: File, kind: string): Promise<{ id: string; status: string }> {
  const fd = new FormData(); fd.append('kind', kind); fd.append('file', file);
  const r = await http.post<{ data: { id: string; status: string } }>(`${A}/imports`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120_000 });
  return r.data.data;
}
export const commitImport = (id: string, skipInvalid: boolean) => post<{ ok: boolean }>(`${A}/imports/${id}/commit`, { skipInvalid });
export const retryImport = (id: string) => post<{ ok: boolean }>(`${A}/imports/${id}/retry-failed`);
export const rollbackImport = (id: string) => post<{ archived: number; keptBecauseProgressed: number; reopened?: number }>(`${A}/imports/${id}/rollback`);

/** Authenticated blob download (template / errors.csv), saved client-side with a chosen filename. */
export async function downloadBlob(url: string, filename: string): Promise<void> {
  const r = await http.get<Blob>(url, { responseType: 'blob' });
  const href = URL.createObjectURL(r.data);
  const a = document.createElement('a'); a.href = href; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

/* exports */
export const listExports = () => get<ExportJob[]>(`${A}/exports`);
export const createExport = (body: unknown) => post<{ id: string; status: string; containsPii: boolean }>(`${A}/exports`, body);
export const exportDownloadUrl = (id: string) => get<SignedUrl>(`${A}/exports/${id}/download-url`);

/* cms */
export const listContent = (params: object) => page<ContentRow>(`${A}/content`, params);
export const getContent = (id: string) => get<ContentPage>(`${A}/content/${id}`);
export const getContentRevisions = (id: string) => get<{ id: string; version: number; changedBy: string | null; createdAt: string }[]>(`${A}/content/${id}/revisions`);
export const createContent = (body: unknown) => post<ContentPage>(`${A}/content`, body);
export const updateContent = (id: string, body: unknown) => patch<ContentPage>(`${A}/content/${id}`, body);
export const contentAction = (id: string, action: 'submit' | 'review' | 'publish' | 'unpublish' | 'archive', body?: unknown) => post<unknown>(`${A}/content/${id}/${action}`, body);
export const listAuthors = () => get<Author[]>(`${A}/authors`);
export const createAuthor = (body: unknown) => post<Author>(`${A}/authors`, body);
export const listFaqs = () => get<FaqItem[]>(`${A}/faqs`);
export const createFaq = (body: unknown) => post<FaqItem>(`${A}/faqs`, body);
export const updateFaq = (id: string, body: unknown) => put<FaqItem>(`${A}/faqs/${id}`, body);
export const publishFaq = (id: string, published: boolean) => post<{ ok: boolean }>(`${A}/faqs/${id}/publish`, { published });
export const listRedirects = () => get<Redirect[]>(`${A}/redirects`);
export const createRedirect = (body: unknown) => post<Redirect>(`${A}/redirects`, body);
export const deleteRedirect = (id: string) => del<{ ok: boolean }>(`${A}/redirects/${id}`);
export async function uploadMedia(file: File, altText: string): Promise<MediaItem> {
  const fd = new FormData(); fd.append('altText', altText); fd.append('file', file);
  const r = await http.post<{ data: MediaItem }>(`${A}/media`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
  return r.data.data;
}
export const createConsent = (body: unknown) => post<{ id: string; purpose: string; version: number }>(`${A}/consent-versions`, body);
