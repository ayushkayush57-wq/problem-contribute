import {
  BarChart3,
  Boxes,
  ClipboardList,
  Coins,
  Handshake,
  Inbox,
  ListChecks,
  Megaphone,
  Newspaper,
  Search,
  Settings,
  Star,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  to: string;
  perm?: string | string[];
  anyOf?: string[];
  /** Key of a "Today" counter (GET /admin/today): its count is shown as a badge on this item. */
  counter?: string;
}
export interface NavGroup {
  /** Stable id; matches the `section` of the Today counters. */
  key: string;
  title: string;
  icon: LucideIcon;
  items: NavItem[];
}

/**
 * The admin information architecture: 14 sections, each one rail entry with its pages (tabs) beneath it.
 * Every route that existed before the reorganisation is still here under the same URL (test: adminNav.test.ts).
 * Permission strings are the backend's. Gating here is UX only; the API enforces.
 */
export const ADMIN_NAV: NavGroup[] = [
  {
    key: 'today',
    title: 'Today',
    icon: ListChecks,
    items: [
      { label: 'Queue', to: '/admin/today' },
      { label: 'Dashboard', to: '/admin', perm: 'dashboard:view' },
      { label: 'My follow-ups', to: '/admin/followups', perm: 'leads:work' },
    ],
  },
  {
    key: 'money',
    title: 'Money',
    icon: Coins,
    items: [
      { label: 'Commissions', to: '/admin/commissions', perm: 'commissions:view' },
      { label: 'Commission rules', to: '/admin/commission-rules', perm: 'commissions:view' },
      { label: 'Conversions', to: '/admin/conversions', perm: 'conversions:view' },
      { label: 'Attribution', to: '/admin/attribution', perm: 'conversions:view' },
      { label: 'Liability & reconciliation', to: '/admin/finance', perm: 'finance:reports' },
      { label: 'Reconciliation', to: '/admin/partner-ops/recon', perm: 'partners:portal_manage' },
    ],
  },
  {
    key: 'traffic',
    title: 'Traffic',
    icon: BarChart3,
    items: [
      { label: 'Analytics', to: '/admin/analytics', perm: 'reports:view' },
      { label: 'Experiments', to: '/admin/experiments', perm: 'experiments:manage' },
    ],
  },
  {
    key: 'offers',
    title: 'Offers',
    icon: Megaphone,
    items: [
      { label: 'Campaigns', to: '/admin/campaigns', perm: 'campaigns:view' },
      {
        label: 'Affiliates & influencers',
        to: '/admin/publishers',
        perm: 'publishers:view',
        counter: 'publishers',
      },
      { label: 'Reports', to: '/admin/reports', perm: 'reports:view' },
    ],
  },
  {
    key: 'catalogue',
    title: 'Catalogue',
    icon: Boxes,
    items: [
      { label: 'Products', to: '/admin/products', perm: 'products:view' },
      { label: 'Categories', to: '/admin/categories', perm: 'products:view' },
      { label: 'Partners', to: '/admin/partners', perm: 'partners:view' },
      { label: 'Eligibility rules', to: '/admin/eligibility', perm: 'eligibility:rules_view' },
      { label: 'Exports', to: '/admin/exports', perm: 'data:export' },
    ],
  },
  {
    key: 'product-data',
    title: 'Product data',
    icon: ClipboardList,
    items: [
      { label: 'Fill in fields', to: '/admin/product-data', perm: 'products:view' },
      {
        label: 'Data audit',
        to: '/admin/product-data/audit',
        perm: 'products:view',
        counter: 'data_quality',
      },
      { label: 'Workbook', to: '/admin/product-data/workbook', perm: 'products:view' },
      { label: 'Change log', to: '/admin/product-data/changes', perm: 'products:view' },
      { label: 'Imports', to: '/admin/imports', perm: 'imports:manage' },
    ],
  },
  {
    key: 'partners',
    title: 'Partners',
    icon: Handshake,
    items: [
      { label: 'Overview & SLA', to: '/admin/partner-ops', perm: 'partners:portal_manage' },
      { label: 'Portal users', to: '/admin/partner-ops/users', perm: 'partners:portal_manage' },
      { label: 'API keys', to: '/admin/partner-ops/keys', perm: 'partners:portal_manage' },
      { label: 'Rate feeds', to: '/admin/partner-ops/feeds', perm: 'feeds:manage' },
      { label: 'Invoices', to: '/admin/partner-ops/invoices', perm: 'partners:portal_manage' },
      { label: 'Lender pages', to: '/admin/lender-pages', perm: 'partners:view' },
    ],
  },
  {
    key: 'applications',
    title: 'Applications',
    icon: Inbox,
    items: [
      {
        label: 'Applications',
        to: '/admin/applications',
        perm: 'applications:view',
        counter: 'applications',
      },
      {
        label: 'Employer verification',
        to: '/admin/employer-verification',
        perm: 'employer:verify',
      },
      { label: 'Document vault', to: '/admin/vault', perm: 'vault:view_meta' },
      { label: 'Fraud review', to: '/admin/fraud', perm: 'fraud:review' },
      { label: 'Advisor workbench', to: '/admin/advisor', perm: 'advisor:work' },
    ],
  },
  {
    key: 'payouts',
    title: 'Payouts & disputes',
    icon: Wallet,
    items: [
      { label: 'Payouts', to: '/admin/payouts', perm: 'payouts:view', counter: 'payout_requests' },
      { label: 'Disputes', to: '/admin/disputes', perm: 'disputes:view', counter: 'disputes' },
      { label: 'Approvals', to: '/admin/approvals', perm: 'approvals:view', counter: 'approvals' },
    ],
  },
  {
    key: 'pages-seo',
    title: 'Pages & SEO',
    icon: Search,
    items: [
      { label: 'Pages & articles', to: '/admin/content', perm: 'cms:view' },
      { label: 'SEO overview', to: '/admin/seo', perm: 'seo:view' },
      { label: 'SEO pages', to: '/admin/seo/pages', perm: 'seo:view' },
      { label: 'SEO issues', to: '/admin/seo/issues', perm: 'seo:view' },
      { label: 'Broken links', to: '/admin/seo/broken-links', perm: 'seo:view' },
      { label: 'Suggestions', to: '/admin/seo/suggestions', perm: 'seo:view' },
      { label: 'Gaps', to: '/admin/seo/gaps', perm: 'seo:view' },
      { label: 'Content sheet', to: '/admin/seo/content-sheet', perm: 'seo:view' },
      { label: 'Keywords', to: '/admin/seo/keywords', perm: 'seo:view' },
      { label: 'Competitors', to: '/admin/seo/competitors', perm: 'seo:view' },
      { label: 'PageSpeed', to: '/admin/seo/pagespeed', perm: 'seo:view' },
      { label: 'SEO alerts', to: '/admin/seo/alerts', perm: 'seo:view', counter: 'seo_alerts' },
      { label: 'Quoted figures', to: '/admin/seo/figures', perm: 'seo:view' },
      { label: 'SEO jobs', to: '/admin/seo/jobs', perm: 'seo:view' },
      { label: 'SEO settings', to: '/admin/seo/settings', perm: 'seo:view' },

      { label: 'Redirects', to: '/admin/redirects', perm: 'seo:manage' },
      { label: 'Translations', to: '/admin/translations', perm: 'glossary:manage' },
      { label: 'Rate tracker', to: '/admin/rate-tracker', perm: 'partners:view' },
    ],
  },
  {
    key: 'blog',
    title: 'Blog & news',
    icon: Newspaper,
    items: [
      { label: 'Authors', to: '/admin/authors', perm: 'cms:view' },
      { label: 'Media', to: '/admin/media', perm: 'media:manage' },
      { label: 'Glossary', to: '/admin/glossary', perm: 'glossary:manage' },
    ],
  },
  {
    key: 'reviews',
    title: 'Reviews & FAQs',
    icon: Star,
    items: [
      {
        label: 'Reviews & Q&A',
        to: '/admin/reviews',
        perm: 'reviews:moderate',
        counter: 'reviews',
      },
      { label: 'FAQs', to: '/admin/faqs', perm: 'cms:view' },
    ],
  },
  {
    key: 'audience',
    title: 'Audience',
    icon: Users,
    items: [
      { label: 'Leads', to: '/admin/leads', counter: 'leads' },
      { label: 'Customers', to: '/admin/customers', perm: 'customers:view' },
      { label: 'Support tickets', to: '/admin/tickets', perm: 'support:view', counter: 'tickets' },
      { label: 'Callbacks', to: '/admin/callbacks', perm: 'callbacks:work', counter: 'callbacks' },
      {
        label: 'Complaints',
        to: '/admin/complaints',
        perm: 'complaints:manage',
        counter: 'complaints',
      },
      { label: 'Notifications', to: '/admin/notifications', perm: 'notifications:view' },
      {
        label: 'Chatbot',
        to: '/admin/chatbot',
        anyOf: ['chatbot:manage', 'chatbot:view_transcripts'],
      },
    ],
  },
  {
    key: 'system',
    title: 'System',
    icon: Settings,
    items: [
      { label: 'Staff users', to: '/admin/users', perm: 'users:view' },
      { label: 'Roles & permissions', to: '/admin/roles', perm: 'roles:view' },
      { label: 'Audit log', to: '/admin/audit', perm: 'audit:view' },
      { label: 'Settings & flags', to: '/admin/settings', perm: 'settings:view' },
      { label: 'Public features', to: '/admin/public-features', perm: 'settings:view' },
      { label: 'Teams & routing', to: '/admin/teams', perm: 'teams:manage' },
      { label: 'Lead workflow', to: '/admin/lead-workflow', perm: 'leads:configure' },
      { label: 'Integrations & webhooks', to: '/admin/integrations', perm: 'integrations:view' },
      { label: 'System status', to: '/admin/system', perm: 'system:view' },
      { label: 'Data maintenance', to: '/admin/maintenance', perm: 'retention:view' },
      {
        label: 'Privacy requests',
        to: '/admin/privacy-requests',
        perm: 'privacy:view',
        counter: 'privacy',
      },
      { label: 'Data erasure', to: '/admin/privacy/erasure', perm: 'erasure:run' },
      { label: 'Consent texts', to: '/admin/consent', perm: 'consent:manage' },
    ],
  },
];

/** The section and page a pathname belongs to (longest matching `to` wins), for breadcrumbs and the tab strip. */
export function locate(pathname: string): { group: NavGroup; item: NavItem } | null {
  let best: { group: NavGroup; item: NavItem } | null = null;
  for (const group of ADMIN_NAV)
    for (const item of group.items) {
      const hit =
        item.to === '/admin'
          ? pathname === '/admin'
          : pathname === item.to || pathname.startsWith(`${item.to}/`);
      if (hit && (!best || item.to.length > best.item.to.length)) best = { group, item };
    }
  return best;
}
