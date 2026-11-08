import { del, get } from '@/lib/api/client';

export const docsKey = (appId: string) => ['account', 'apps', appId, 'documents'] as const;

export interface MyDocument {
  id: string; docType: string; status: string; filename: string | null; mime: string | null; sizeBytes: number | null; updatedAt: string;
  canDownload: boolean; canDelete: boolean; deleteBlockedReason: string | null;
}

export const listMyDocuments = (appId: string) => get<MyDocument[]>(`/me/applications/${encodeURIComponent(appId)}/documents`);
/** The API returns an absolute link built from PUBLIC_BASE_URL; use its path so it always goes through this site's /api proxy. */
export async function documentDownloadUrl(appId: string, docId: string): Promise<{ url: string }> {
  const r = await get<{ url: string; expiresInSeconds: number }>(`/me/applications/${encodeURIComponent(appId)}/documents/${docId}/download-url`);
  const u = new URL(r.url, window.location.origin);
  return { url: `${u.pathname}${u.search}` };
}
export const deleteMyDocument = (appId: string, docId: string) => del(`/me/applications/${encodeURIComponent(appId)}/documents/${docId}`);
