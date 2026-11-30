import { Navigate, useParams, type RouteObject } from 'react-router-dom';

const L = <T extends Record<string, unknown>>(load: () => Promise<T>, name: keyof T): RouteObject['lazy'] =>
  async () => ({ Component: (await load())[name] as never });

/** E9 public content/SEO routes. Mounted at the root inside PublicLayout (see features/public/routes.tsx). */
export const routes: RouteObject[] = [
  { path: 'lenders', lazy: L(() => import('./pages/Lenders'), 'LendersIndex') },
  { path: 'lenders/:slug', lazy: L(() => import('./pages/Lenders'), 'LenderDetail') },
  { path: 'loans/:categoryKey/in/:city', lazy: L(() => import('./pages/CityCompare'), 'CityPage') },
  { path: 'compare/:pair', lazy: L(() => import('./pages/CityCompare'), 'LenderComparePage') },
  { path: 'glossary', lazy: L(() => import('./pages/Glossary'), 'GlossaryIndex') },
  { path: 'glossary/:slug', lazy: L(() => import('./pages/Glossary'), 'GlossaryTermPage') },
  // Rate tracker is hidden: its URLs redirect to the loan lists. Restore the two lazy routes below to bring it back.
  // { path: 'rates', lazy: L(() => import('./pages/Rates'), 'RatesIndex') },
  // { path: 'rates/:categoryKey', lazy: L(() => import('./pages/Rates'), 'CategoryRatesPage') },
  { path: 'rates', element: <Navigate to="/loans" replace /> },
  { path: 'rates/:categoryKey', Component: RatesRedirect },
];

function RatesRedirect() {
  const { categoryKey } = useParams();
  return <Navigate to={categoryKey ? `/loans/${categoryKey}` : '/loans'} replace />;
}
