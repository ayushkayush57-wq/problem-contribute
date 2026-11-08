import type { RouteObject } from 'react-router-dom';

/** Mounted inside the admin layout at /admin/chatbot. The page gates each tab by permission; the API enforces both. */
export const routes: RouteObject[] = [
  { path: 'chatbot', lazy: () => import('./ChatbotAdmin').then((m) => ({ Component: m.default })) },
];
