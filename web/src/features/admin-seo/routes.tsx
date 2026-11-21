import type { RouteObject } from 'react-router-dom';
import { RequireAuth } from '@/lib/auth/guards';

const L = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: () => load().then((m) => ({ Component: m.default })),
});
const guard = (permission: string, children: RouteObject[]): RouteObject => ({
  element: <RequireAuth types={['STAFF']} permission={permission} />,
  children,
});

/** Mounted inside the admin layout at /admin/... */
export const routes: RouteObject[] = [
  guard('glossary:manage', [
    { path: 'glossary', ...L(() => import('./Glossary')) },
    { path: 'translations', ...L(() => import('./Translations')) },
  ]),
  guard('partners:view', [{ path: 'lender-pages', ...L(() => import('./LenderPages')) }]),
  { path: 'rate-tracker', ...L(() => import('./RatesAdmin')) },
  guard('seo:view', [
    { path: 'seo', lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoOverview })) },
    {
      path: 'seo/pages',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoPages })),
    },
    {
      path: 'seo/issues',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoIssues })),
    },
    {
      path: 'seo/broken-links',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoBrokenLinks })),
    },
    {
      path: 'seo/suggestions',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoSuggestions })),
    },
    {
      path: 'seo/gaps',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoGaps })),
    },
    {
      path: 'seo/content-sheet',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoContentSheet })),
    },
    {
      path: 'seo/keywords',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoKeywords })),
    },
    {
      path: 'seo/competitors',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoCompetitors })),
    },
    {
      path: 'seo/pagespeed',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoPageSpeed })),
    },
    {
      path: 'seo/alerts',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoAlerts })),
    },
    {
      path: 'seo/figures',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoFigures })),
    },
    {
      path: 'seo/jobs',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoJobs })),
    },
    {
      path: 'seo/settings',
      lazy: () => import('./SeoScreens').then((m) => ({ Component: m.SeoSettings })),
    },
  ]),
];
