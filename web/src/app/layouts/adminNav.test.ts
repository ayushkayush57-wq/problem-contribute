import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, locate } from './adminNav';

/** Every admin page reachable from the rail before the 14-section reorganisation. None may disappear. */
const BEFORE = [
  '/admin',
  '/admin/advisor',
  '/admin/analytics',
  '/admin/applications',
  '/admin/approvals',
  '/admin/attribution',
  '/admin/audit',
  '/admin/authors',
  '/admin/callbacks',
  '/admin/campaigns',
  '/admin/categories',
  '/admin/chatbot',
  '/admin/commission-rules',
  '/admin/commissions',
  '/admin/complaints',
  '/admin/consent',
  '/admin/content',
  '/admin/conversions',
  '/admin/customers',
  '/admin/eligibility',
  '/admin/employer-verification',
  '/admin/experiments',
  '/admin/exports',
  '/admin/faqs',
  '/admin/finance',
  '/admin/followups',
  '/admin/fraud',
  '/admin/glossary',
  '/admin/imports',
  '/admin/integrations',
  '/admin/lead-workflow',
  '/admin/leads',
  '/admin/lender-pages',
  '/admin/maintenance',
  '/admin/media',
  '/admin/notifications',
  '/admin/partner-ops',
  '/admin/partner-ops/feeds',
  '/admin/partner-ops/invoices',
  '/admin/partner-ops/keys',
  '/admin/partner-ops/recon',
  '/admin/partner-ops/users',
  '/admin/partners',
  '/admin/payouts',
  '/admin/privacy-requests',
  '/admin/privacy/erasure',
  '/admin/product-data',
  '/admin/product-data/audit',
  '/admin/product-data/changes',
  '/admin/product-data/workbook',
  '/admin/products',
  '/admin/publishers',
  '/admin/rate-tracker',
  '/admin/redirects',
  '/admin/reports',
  '/admin/reviews',
  '/admin/roles',
  '/admin/settings',
  '/admin/system',
  '/admin/teams',
  '/admin/tickets',
  '/admin/translations',
  '/admin/users',
  '/admin/vault',
];

const all = ADMIN_NAV.flatMap((g) => g.items);

describe('admin information architecture', () => {
  it('has the fourteen sections', () => {
    expect(ADMIN_NAV.map((g) => g.title)).toEqual([
      'Today',
      'Money',
      'Traffic',
      'Offers',
      'Catalogue',
      'Product data',
      'Partners',
      'Applications',
      'Payouts & disputes',
      'Pages & SEO',
      'Blog & news',
      'Reviews & FAQs',
      'Audience',
      'System',
    ]);
  });

  it('keeps every page that was reachable before', () => {
    const now = new Set(all.map((i) => i.to));
    expect(BEFORE.filter((to) => !now.has(to))).toEqual([]);
  });

  it('lists each page once (a page in two sections would double-count badges)', () => {
    const tos = all.map((i) => i.to);
    expect(new Set(tos).size).toBe(tos.length);
  });

  it('has unique section keys', () => {
    expect(new Set(ADMIN_NAV.map((g) => g.key)).size).toBe(ADMIN_NAV.length);
  });

  it('binds badges only to counters the Today endpoint serves', () => {
    const served = [
      'payout_requests',
      'disputes',
      'seo_alerts',
      'approvals',
      'applications',
      'publishers',
      'reviews',
      'tickets',
      'callbacks',
      'complaints',
      'leads',
      'privacy',
      'data_quality',
    ];
    for (const i of all) if (i.counter) expect(served).toContain(i.counter);
  });

  it('finds the section and page for a path, longest match first', () => {
    expect(locate('/admin/product-data/audit')?.item.label).toBe('Data audit');
    expect(locate('/admin/products/abc')?.group.title).toBe('Catalogue');
    expect(locate('/admin/partner-ops/recon')?.item.label).toBe('Reconciliation');
    expect(locate('/admin')?.item.label).toBe('Dashboard');
    expect(locate('/admin/nope')).toBeNull();
  });
});
