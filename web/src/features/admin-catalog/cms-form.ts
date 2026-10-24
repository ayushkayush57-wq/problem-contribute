import { commaToList, linesToList } from './convert';

export const RESERVED_SLUG_ROOTS = ['admin', 'api', 'portal', 'me', 'r', 'files', 'sitemap', 'robots', 'customer', 'webhooks', 'health'];
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*)*$/;

export interface ContentForm {
  type: string; slug: string; title: string; bodyMarkdown: string; excerpt: string; authorId: string; metaTitle: string; metaDescription: string; canonicalPath: string;
  ogTitle: string; ogDescription: string; ogImageMediaId: string; noindex: boolean; parentSlug: string; relatedSlugs: string; containsFinancialClaims: boolean; sources: string;
}
export const emptyContentForm = (): ContentForm => ({ type: 'ARTICLE', slug: '', title: '', bodyMarkdown: '', excerpt: '', authorId: '', metaTitle: '', metaDescription: '', canonicalPath: '', ogTitle: '', ogDescription: '', ogImageMediaId: '', noindex: false, parentSlug: '', relatedSlugs: '', containsFinancialClaims: false, sources: '' });

export function slugError(slug: string): string | null {
  if (slug.length < 2 || slug.length > 120) return 'Slug must be 2 to 120 characters';
  if (!SLUG_RE.test(slug)) return 'Lowercase letters, digits and hyphens; nested paths separated by /';
  if (RESERVED_SLUG_ROOTS.includes(slug.split('/')[0]!)) return `"${slug.split('/')[0]}" is a reserved first segment`;
  return null;
}

export function buildContentPayload(f: ContentForm, mode: 'create' | 'update'): { payload: Record<string, unknown>; errors: Record<string, string> } {
  const e: Record<string, string> = {};
  const se = slugError(f.slug.trim()); if (se) e.slug = se;
  if (f.title.trim().length < 3 || f.title.length > 200) e.title = 'Title must be 3 to 200 characters';
  if (!f.bodyMarkdown.trim() || f.bodyMarkdown.length > 100000) e.bodyMarkdown = 'Body is required (max 100,000 characters)';
  if (f.excerpt.length > 500) e.excerpt = 'At most 500 characters';
  if (f.metaTitle.length > 70) e.metaTitle = 'At most 70 characters';
  if (f.metaDescription.length > 170) e.metaDescription = 'At most 170 characters';
  if (f.ogTitle.length > 100) e.ogTitle = 'At most 100 characters';
  if (f.ogDescription.length > 200) e.ogDescription = 'At most 200 characters';
  if (f.canonicalPath && (!/^\/[A-Za-z0-9\-._~/%]*$/.test(f.canonicalPath) || f.canonicalPath.length > 200)) e.canonicalPath = 'Internal path starting with /';
  const related = commaToList(f.relatedSlugs); if (related.length > 20) e.relatedSlugs = 'At most 20';
  const sources = linesToList(f.sources); if (sources.length > 30 || sources.some((s) => s.length > 300)) e.sources = 'At most 30 sources of 300 characters';
  if (f.containsFinancialClaims && sources.length === 0) e.sources = 'Sources are required when the page contains financial claims';
  if (f.ogImageMediaId && !/^[0-9a-f-]{36}$/i.test(f.ogImageMediaId)) e.ogImageMediaId = 'Must be a media id (UUID)';
  const p: Record<string, unknown> = {
    slug: f.slug.trim(), title: f.title.trim(), bodyMarkdown: f.bodyMarkdown, excerpt: f.excerpt, metaTitle: f.metaTitle, metaDescription: f.metaDescription, ogTitle: f.ogTitle, ogDescription: f.ogDescription,
    noindex: f.noindex, relatedSlugs: related, containsFinancialClaims: f.containsFinancialClaims, sources,
  };
  if (f.authorId) p.authorId = f.authorId;
  if (f.canonicalPath) p.canonicalPath = f.canonicalPath;
  if (f.parentSlug) p.parentSlug = f.parentSlug;
  if (mode === 'create') { p.type = f.type; if (f.ogImageMediaId) p.ogImageMediaId = f.ogImageMediaId; for (const k of ['excerpt', 'metaTitle', 'metaDescription', 'ogTitle', 'ogDescription'] as const) if (p[k] === '') delete p[k]; }
  return { payload: p, errors: e };
}
