import type { RouteObject } from 'react-router-dom';

/** Public (token-authorised) pages of the vault / co-applicant area, mounted inside PublicLayout. */
export const publicRoutes: RouteObject[] = [
  {
    path: 'co-applicant/respond',
    lazy: () => import('./CoApplicantRespond').then((m) => ({ Component: m.default })),
  },
];
