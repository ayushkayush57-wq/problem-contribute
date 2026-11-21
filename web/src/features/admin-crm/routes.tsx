import type { RouteObject } from 'react-router-dom';

const L = (
  loader: () => Promise<Record<string, unknown>>,
  exportName = 'default',
): Pick<RouteObject, 'lazy'> => ({
  lazy: () => loader().then((m) => ({ Component: m[exportName] as never })),
});

export const routes: RouteObject[] = [
  { index: true, ...L(() => import('./DashboardPage')) },
  { path: 'reports', ...L(() => import('./ReportsPage'), 'ReportsListPage') },
  { path: 'reports/:name', ...L(() => import('./ReportsPage'), 'ReportDetailPage') },
  { path: 'leads', ...L(() => import('./LeadsPage')) },
  { path: 'leads/:id', ...L(() => import('./LeadDetailPage')) },
  { path: 'followups', ...L(() => import('./FollowupsPage')) },
  { path: 'applications', ...L(() => import('./ApplicationsPage')) },
  { path: 'applications/:id', ...L(() => import('./ApplicationDetailPage')) },
  { path: 'customers', ...L(() => import('./CustomersPage')) },
  { path: 'tickets', ...L(() => import('./TicketsPage')) },
  { path: 'tickets/:id', ...L(() => import('./TicketDetailPage')) },
  { path: 'callbacks', ...L(() => import('./CallbacksPage')) },
  { path: 'reviews', ...L(() => import('./ReviewsModerationPage')) },
  { path: 'privacy-requests', ...L(() => import('./PrivacyPage')) },
  { path: 'teams', ...L(() => import('./TeamsPage')) },
  { path: 'lead-workflow', ...L(() => import('./WorkflowPage')) },
  { path: 'notifications', ...L(() => import('./NotificationsPage')) },
  { path: 'integrations', ...L(() => import('./OpsPages'), 'IntegrationsPage') },
  { path: 'system', ...L(() => import('./OpsPages'), 'SystemPage') },
  { path: 'maintenance', ...L(() => import('./MaintenancePage')) },
  { path: 'settings', ...L(() => import('./SettingsPage')) },
  { path: 'users', ...L(() => import('./UsersPage')) },
  { path: 'roles', ...L(() => import('./RolesPage')) },
  { path: 'audit', ...L(() => import('./AuditPage')) },
];
