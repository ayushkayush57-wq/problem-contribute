import { test } from '@playwright/test';
import { crawl } from './crawl';
import { activeAffiliate, apiStaff, customerLogin, staffLogin, STAFF, STAFF2 } from './helpers';

test.setTimeout(420_000);

test('customer account routes', async ({ page }) => {
  test.skip(!process.env.E2E_API_LOG, 'needs E2E_API_LOG');
  await customerLogin(page);
  await crawl(page, 'customer', [
    { path: '/account', name: 'overview' }, { path: '/account/profile', name: 'profile' }, { path: '/account/saved', name: 'saved' },
    { path: '/account/enquiries', name: 'enquiries' }, { path: '/account/applications', name: 'applications' }, { path: '/account/privacy', name: 'privacy' },
    { path: '/account/notifications', name: 'notifications' }, { path: '/account/support', name: 'support' }, { path: '/account/security', name: 'security' },
  ]);
});

test('affiliate portal routes', async ({ page }) => {
  await staffLogin(page, STAFF); // enrol TOTP for both staff first (UI), then use API sessions for setup
  await page.context().clearCookies(); await page.evaluate(() => localStorage.clear());
  const ctx2 = await page.context().browser()!.newContext(); const p2 = await ctx2.newPage(); await staffLogin(p2, STAFF2); await ctx2.close();
  const A = await apiStaff(STAFF); const B = await apiStaff(STAFF2);
  await activeAffiliate(page, A, B);
  await crawl(page, 'affiliate', [
    { path: '/portal/dashboard', name: 'dashboard' }, { path: '/portal/verification', name: 'verification' }, { path: '/portal/campaigns', name: 'campaigns' },
    { path: '/portal/content', name: 'content' }, { path: '/portal/links', name: 'links' }, { path: '/portal/leads', name: 'leads' },
    { path: '/portal/commissions', name: 'commissions' }, { path: '/portal/payouts', name: 'payouts' }, { path: '/portal/notifications', name: 'notifications' },
    { path: '/portal/security', name: 'security' }, { path: '/portal/support', name: 'support' },
  ]);
});

test('admin routes', async ({ page }) => {
  await staffLogin(page, STAFF);
  const A = await apiStaff(STAFF);
  const product = (await A.get('/admin/products?pageSize=1'))[0]?.id as string | undefined;
  const lead = (await A.get('/admin/leads?pageSize=1'))[0]?.id as string | undefined;
  const partner = (await A.get('/admin/partners?pageSize=1'))[0]?.id as string | undefined;
  const publisher = (await A.get('/admin/publishers?pageSize=1'))[0]?.id as string | undefined;
  const campaign = (await A.get('/admin/campaigns?pageSize=1'))[0]?.id as string | undefined;
  const v = (path: string, name: string, extra = {}) => ({ path, name, ...extra });
  await crawl(page, 'admin', [
    v('/admin', 'dashboard'), v('/admin/reports', 'reports'),
    v('/admin/products', 'products'), v('/admin/products/new', 'product-new'), ...(product ? [v(`/admin/products/${product}`, 'product-detail')] : []),
    v('/admin/categories', 'categories'), v('/admin/partners', 'partners'), ...(partner ? [v(`/admin/partners/${partner}`, 'partner-detail')] : []),
    v('/admin/imports', 'imports'), v('/admin/exports', 'exports'),
    v('/admin/content', 'cms-content'), v('/admin/faqs', 'faqs'), v('/admin/authors', 'authors'), v('/admin/redirects', 'redirects'), v('/admin/media', 'media'), v('/admin/consent', 'consent'),
    v('/admin/leads', 'leads'), ...(lead ? [v(`/admin/leads/${lead}`, 'lead-detail')] : []), v('/admin/followups', 'followups'),
    v('/admin/applications', 'applications'), v('/admin/customers', 'customers'), v('/admin/tickets', 'tickets'), v('/admin/privacy-requests', 'privacy'),
    v('/admin/publishers', 'publishers'), ...(publisher ? [v(`/admin/publishers/${publisher}`, 'publisher-detail')] : []),
    v('/admin/campaigns', 'campaigns'), v('/admin/campaigns/new', 'campaign-new'), ...(campaign ? [v(`/admin/campaigns/${campaign}`, 'campaign-detail')] : []),
    v('/admin/conversions', 'conversions'), v('/admin/attribution', 'attribution'),
    v('/admin/commissions', 'commissions'), v('/admin/commission-rules', 'rules'), v('/admin/payouts', 'payouts'), v('/admin/approvals', 'approvals'), v('/admin/finance', 'finance'),
    v('/admin/teams', 'teams'), v('/admin/lead-workflow', 'workflow'), v('/admin/notifications', 'notifications'), v('/admin/integrations', 'integrations'),
    v('/admin/system', 'system'), v('/admin/settings', 'settings'), v('/admin/maintenance', 'maintenance'),
    v('/admin/users', 'users'), v('/admin/roles', 'roles'), v('/admin/audit', 'audit'),
  ]);
});
