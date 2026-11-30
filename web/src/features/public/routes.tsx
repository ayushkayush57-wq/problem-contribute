import type { RouteObject } from 'react-router-dom';
import ProductList from './pages/ProductList';
import { routes as discoveryRoutes } from '../discovery/routes';
import { publicRoutes as complaintRoutes } from '../complaints/routes';

const lazyPage = (load: () => Promise<{ default: React.ComponentType }>) => ({
  lazy: () => load().then((m) => ({ Component: m.default })),
});
const staticPage = (slug: 'about' | 'privacy-policy' | 'terms'): RouteObject => ({
  path: slug,
  lazy: () =>
    import('./pages/StaticPage').then((m) => ({ Component: () => <m.default slug={slug} /> })),
});

/** Mounted at root inside PublicLayout. */
export const routes: RouteObject[] = [
  { index: true, ...lazyPage(() => import('./pages/Home')) },
  { path: 'products', Component: () => <ProductList /> },
  { path: 'loans', Component: () => <ProductList vertical="LOAN" /> },
  { path: 'loans/:categoryKey', Component: () => <ProductList vertical="LOAN" /> },
  { path: 'insurance', Component: () => <ProductList vertical="INSURANCE" /> },
  { path: 'insurance/:categoryKey', Component: () => <ProductList vertical="INSURANCE" /> },
  { path: 'category/:key', Component: () => <ProductList /> },
  { path: 'products/:slug', ...lazyPage(() => import('./pages/ProductDetail')) },
  { path: 'compare', ...lazyPage(() => import('./pages/Compare')) },
  { path: 'content/*', ...lazyPage(() => import('./pages/Content')) },
  { path: 'learn', ...lazyPage(() => import('./pages/Learn')) },
  { path: 'faqs', ...lazyPage(() => import('./pages/Faqs')) },
  { path: 'search', ...lazyPage(() => import('./pages/Search')) },
  { path: 'explore/:group', ...lazyPage(() => import('./pages/Explore')) },
  {
    path: 'privacy/withdraw',
    lazy: () => import('./apply/WithdrawConsent').then((m) => ({ Component: m.default })),
  },
  staticPage('about'),
  staticPage('privacy-policy'),
  staticPage('terms'),
  { path: 'contact', ...lazyPage(() => import('./pages/Contact')) },
  ...discoveryRoutes,
  ...complaintRoutes,
  // Unowned paths: redirect table, then CMS page at /<slug>, else a branded not-found state.
  {
    path: '*',
    ...lazyPage(() => import('./pages/Content').then((m) => ({ default: m.RootContent }))),
  },
];
