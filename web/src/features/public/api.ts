import { get, http, page, post, put, del } from '@/lib/api/client';
import type { ApiCategory, CategoriesResult, Comparison, ContentListQuery, ContentPage, ContentSummary, Faq, ProductQuery, PublicProduct } from './types';

export const pk = {
  products: (q: ProductQuery) => ['public', 'products', q] as const,
  product: (slug: string) => ['public', 'product', slug] as const,
  faqs: (c?: string) => ['public', 'faqs', c ?? ''] as const,
  content: (slug: string, locale = 'en') => ['public', 'content', slug, locale] as const,
  compare: (slugs: string[]) => ['public', 'compare', slugs.join(',')] as const,
  categories: ['public', 'categories'] as const,
  contentList: (q: ContentListQuery) => ['public', 'content-list', q] as const,
  saved: ['me', 'saved-products'] as const,
};

export const listProducts = (q: ProductQuery) => page<PublicProduct>('/products', q);
export const getProduct = (slug: string) => get<PublicProduct>(`/products/${encodeURIComponent(slug)}`);
export const getFaqs = (category?: string) => get<Faq[]>('/faqs', category ? { category } : undefined);
export const getContent = (slug: string, locale?: string) => get<ContentPage>(`/content/${slug.split('/').map(encodeURIComponent).join('/')}`, locale && locale !== 'en' ? { locale } : undefined);
export const compareProducts = (slugs: string[]) => post<Comparison>('/comparisons', { slugs });
export const getSaved = () => get<{ slug: string; name: string }[]>('/me/saved-products');
export const saveProduct = (slug: string) => put(`/me/saved-products/${encodeURIComponent(slug)}`);
export const unsaveProduct = (slug: string) => del(`/me/saved-products/${encodeURIComponent(slug)}`);

/** GET /redirects/resolve: `{data: {to, status} | null}`. Staff-managed redirects (301/302/307/308). */
export const resolveRedirect = (path: string) => get<{ to: string; status: number } | null>('/redirects/resolve', { path });

/** GET /categories: active categories (insurance only while distribution is enabled) with `meta.insuranceEnabled`. */
export async function getCategories(): Promise<CategoriesResult> {
  const r = (await http.get<{ data: ApiCategory[]; meta?: { insuranceEnabled?: boolean } }>('/categories')).data;
  return { categories: r.data, insuranceEnabled: r.meta?.insuranceEnabled === true };
}
/** GET /content: published, indexable pages (summary only). */
export const listContent = (q: ContentListQuery) => page<ContentSummary>('/content', q);
