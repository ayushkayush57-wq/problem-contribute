import { del, get, page, patch, post, put } from '@/lib/api/client';

const A = '/admin';
export type TStatus = 'DRAFT' | 'REVIEW' | 'PUBLISHED';
export interface GlossaryRow { id: string; slug: string; locale: string; term: string; definition: string; status: TStatus; updatedAt: string }
export interface TranslationRow { id: string; contentPageId: string; locale: string; title: string; excerpt: string | null; bodyMarkdown: string; status: TStatus; updatedAt: string }
export interface LenderProfile {
  id: string; publicId: string; displayName: string; status: string; lenderKind: string | null; description: string | null; websiteUrl: string | null;
  rbiLicenceNo: string | null; irdaiRegNo: string | null; cities: string[]; grievanceOfficerName: string | null; grievanceOfficerEmail: string | null; grievanceOfficerPhone: string | null;
  customerCarePhone: string | null; customerCareEmail: string | null; customerCareUrl: string | null; publicSlugHint?: string;
}

export const sk = {
  glossary: ['seo', 'glossary'] as const,
  translations: (id: string) => ['seo', 'translations', id] as const,
  lender: (id: string) => ['seo', 'lender', id] as const,
  partners: ['seo', 'partners'] as const,
  content: ['seo', 'content'] as const,
};

export const listGlossary = (p: object) => page<GlossaryRow>(`${A}/glossary`, p);
export const createGlossary = (b: unknown) => post<GlossaryRow>(`${A}/glossary`, b);
export const updateGlossary = (id: string, b: unknown) => put<GlossaryRow>(`${A}/glossary/${id}`, b);
export const deleteGlossary = (id: string) => del(`${A}/glossary/${id}`);
export const seedGlossary = () => post<{ created: number; total: number }>(`${A}/glossary/seed-defaults`);

export const listTranslations = (id: string) => get<TranslationRow[]>(`${A}/content/${id}/translations`);
export const saveTranslation = (id: string, locale: string, b: unknown) => put<TranslationRow>(`${A}/content/${id}/translations/${locale}`, b);
export const removeTranslation = (id: string, locale: string) => del(`${A}/content/${id}/translations/${locale}`);
export const listContentPages = (p: object) => page<{ id: string; slug: string; title: string; status: string; type: string }>(`${A}/content`, p);

export const listPartnersLite = (p: object) => page<{ id: string; displayName: string; status: string; type: string }>(`${A}/partners`, p);
export const getLenderProfile = (id: string) => get<LenderProfile>(`${A}/lender-profiles/${id}`);
export const updateLenderProfile = (id: string, b: unknown) => patch<LenderProfile>(`${A}/lender-profiles/${id}`, b);
