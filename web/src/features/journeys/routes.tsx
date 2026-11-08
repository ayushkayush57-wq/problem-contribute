import type { RouteObject } from 'react-router-dom';
import { routes as insuranceQuoteRoutes } from '../insurance/routes';
import { eligibilityRoutes } from './eligibility/routes';

/** Mounted at the root inside PublicLayout. */
export const routes: RouteObject[] = [
  { path: 'calculators', lazy: () => import('./calc/CalculatorsHub').then((m) => ({ Component: m.default })) },
  { path: 'calculators/:slug', lazy: () => import('./calc/CalculatorPage').then((m) => ({ Component: m.default })) },
  { path: 'enquire/:slug', lazy: () => import('./EnquiryPage').then((m) => ({ Component: m.default })) },
  { path: 'enquire', lazy: () => import('./EnquiryPage').then((m) => ({ Component: m.default })) },
  ...insuranceQuoteRoutes,
  { path: 'credit-score', lazy: () => import('@/features/credit/CreditLanding').then((m) => ({ Component: m.default })) },
  { path: 'login', lazy: () => import('./CustomerLogin').then((m) => ({ Component: m.default })) },
  ...eligibilityRoutes,
];
