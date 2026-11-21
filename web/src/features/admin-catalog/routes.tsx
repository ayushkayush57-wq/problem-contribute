import type { RouteObject } from 'react-router-dom';

const L =
  <T extends Record<string, unknown>>(
    load: () => Promise<T>,
    name: keyof T | 'default' = 'default',
  ): RouteObject['lazy'] =>
  async () => ({ Component: (await load())[name as keyof T] as never });

/** Mounted inside the admin layout at /admin/... */
export const routes: RouteObject[] = [
  { path: 'products', lazy: L(() => import('./ProductsList')) },
  { path: 'products/new', lazy: L(() => import('./ProductEdit')) },
  { path: 'products/:id', lazy: L(() => import('./ProductEdit')) },
  { path: 'disputes', lazy: L(() => import('./Disputes')) },
  { path: 'public-features', lazy: L(() => import('./PublicFeatures')) },
  { path: 'apply-clicks', lazy: L(() => import('./ApplyClicks')) },
  { path: 'today', lazy: L(() => import('./TodayQueue')) },
  { path: 'product-data', lazy: L(() => import('./FillInFields')) },
  { path: 'product-data/audit', lazy: L(() => import('./DataAudit')) },
  { path: 'product-data/workbook', lazy: L(() => import('./Workbook')) },
  { path: 'product-data/changes', lazy: L(() => import('./ChangeLog')) },
  { path: 'categories', lazy: L(() => import('./Categories')) },
  { path: 'partners', lazy: L(() => import('./Partners')) },
  { path: 'partners/:id', lazy: L(() => import('./PartnerDetail')) },
  { path: 'imports', lazy: L(() => import('./Imports')) },
  { path: 'exports', lazy: L(() => import('./Exports')) },
  { path: 'content', lazy: L(() => import('./Content'), 'ContentList') },
  { path: 'content/new', lazy: L(() => import('./Content'), 'ContentEdit') },
  { path: 'content/:id', lazy: L(() => import('./Content'), 'ContentEdit') },
  { path: 'faqs', lazy: L(() => import('./CmsMisc'), 'Faqs') },
  { path: 'authors', lazy: L(() => import('./CmsMisc'), 'Authors') },
  { path: 'redirects', lazy: L(() => import('./CmsMisc'), 'Redirects') },
  { path: 'media', lazy: L(() => import('./CmsMisc'), 'Media') },
  { path: 'consent', lazy: L(() => import('./CmsMisc'), 'Consent') },
];
