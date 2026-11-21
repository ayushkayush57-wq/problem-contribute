import { BarChart3, Boxes, Building2, ClipboardList, Coins, FileText, Gauge, Handshake, Headphones, Layers, Megaphone, Settings, ShieldCheck, Upload, Users, Wallet, type LucideIcon } from 'lucide-react';

export interface NavItem { label: string; to: string; perm?: string | string[]; anyOf?: string[] }
export interface NavGroup { title: string; icon: LucideIcon; items: NavItem[] }
/** Permission strings are the backend's (docs/_parts/D). Gating here is UX only; the API enforces. */
export const ADMIN_NAV: NavGroup[] = [
  { title: 'Overview', icon: Gauge, items: [{ label: 'Dashboard', to: '/admin', perm: 'dashboard:view' }, { label: 'Reports', to: '/admin/reports', perm: 'reports:view' }] },
  { title: 'Catalog', icon: Boxes, items: [
    { label: 'Products', to: '/admin/products', perm: 'products:view' },
    { label: 'Categories', to: '/admin/categories', perm: 'products:view' },
    { label: 'Partners', to: '/admin/partners', perm: 'partners:view' },
    { label: 'Imports', to: '/admin/imports', perm: 'imports:manage' },
    { label: 'Exports', to: '/admin/exports', perm: 'data:export' },
    { label: 'Eligibility rules', to: '/admin/eligibility', perm: 'eligibility:rules_view' },
  ] },
  { title: 'Product data', icon: ClipboardList, items: [
    { label: 'Fill in fields', to: '/admin/product-data', perm: 'products:view' },
    { label: 'Data audit', to: '/admin/product-data/audit', perm: 'products:view' },
    { label: 'Workbook', to: '/admin/product-data/workbook', perm: 'products:view' },
    { label: 'Change log', to: '/admin/product-data/changes', perm: 'products:view' },
  ] },
  { title: 'Customers & leads', icon: Users, items: [
    { label: 'Leads', to: '/admin/leads' },
    { label: 'My follow-ups', to: '/admin/followups', perm: 'leads:work' },
    { label: 'Applications', to: '/admin/applications', perm: 'applications:view' },
    { label: 'Customers', to: '/admin/customers', perm: 'customers:view' },
    { label: 'Support tickets', to: '/admin/tickets', perm: 'support:view' },
    { label: 'Callbacks', to: '/admin/callbacks', perm: 'callbacks:work' },
    { label: 'Reviews & Q&A', to: '/admin/reviews', perm: 'reviews:moderate' },
    { label: 'Complaints', to: '/admin/complaints', perm: 'complaints:manage' },
    { label: 'Privacy requests', to: '/admin/privacy-requests', perm: 'privacy:view' },
    { label: 'Advisor workbench', to: '/admin/advisor', perm: 'advisor:work' },
    { label: 'Fraud review', to: '/admin/fraud', perm: 'fraud:review' },
    { label: 'Data erasure', to: '/admin/privacy/erasure', perm: 'erasure:run' },
    { label: 'Document vault', to: '/admin/vault', perm: 'vault:view_meta' },
    { label: 'Employer verification', to: '/admin/employer-verification', perm: 'employer:verify' },
  ] },
  { title: 'Growth', icon: Megaphone, items: [
    { label: 'Affiliates & influencers', to: '/admin/publishers', perm: 'publishers:view' },
    { label: 'Campaigns', to: '/admin/campaigns', perm: 'campaigns:view' },
    { label: 'Conversions', to: '/admin/conversions', perm: 'conversions:view' },
    { label: 'Attribution', to: '/admin/attribution', perm: 'conversions:view' },
    { label: 'Analytics', to: '/admin/analytics', perm: 'reports:view' },
    { label: 'Experiments', to: '/admin/experiments', perm: 'experiments:manage' },
  ] },
  { title: 'Partner operations', icon: Handshake, items: [
    { label: 'Overview & SLA', to: '/admin/partner-ops', perm: 'partners:portal_manage' },
    { label: 'Portal users', to: '/admin/partner-ops/users', perm: 'partners:portal_manage' },
    { label: 'API keys', to: '/admin/partner-ops/keys', perm: 'partners:portal_manage' },
    { label: 'Rate feeds', to: '/admin/partner-ops/feeds', perm: 'feeds:manage' },
    { label: 'Invoices', to: '/admin/partner-ops/invoices', perm: 'partners:portal_manage' },
    { label: 'Reconciliation', to: '/admin/partner-ops/recon', perm: 'partners:portal_manage' },
  ] },
  { title: 'Finance', icon: Wallet, items: [
    { label: 'Commissions', to: '/admin/commissions', perm: 'commissions:view' },
    { label: 'Commission rules', to: '/admin/commission-rules', perm: 'commissions:view' },
    { label: 'Payouts', to: '/admin/payouts', perm: 'payouts:view' },
    { label: 'Approvals', to: '/admin/approvals', perm: 'approvals:view' },
    { label: 'Liability & reconciliation', to: '/admin/finance', perm: 'finance:reports' },
  ] },
  { title: 'Content & SEO', icon: FileText, items: [
    { label: 'Pages & articles', to: '/admin/content', perm: 'cms:view' },
    { label: 'FAQs', to: '/admin/faqs', perm: 'cms:view' },
    { label: 'Authors', to: '/admin/authors', perm: 'cms:view' },
    { label: 'Redirects', to: '/admin/redirects', perm: 'seo:manage' },
    { label: 'Media', to: '/admin/media', perm: 'media:manage' },
    { label: 'Consent texts', to: '/admin/consent', perm: 'consent:manage' },
    { label: 'Glossary', to: '/admin/glossary', perm: 'glossary:manage' },
    { label: 'Translations', to: '/admin/translations', perm: 'glossary:manage' },
    { label: 'Lender pages', to: '/admin/lender-pages', perm: 'partners:view' },
    { label: 'Rate tracker', to: '/admin/rate-tracker', perm: 'partners:view' },
    { label: 'Chatbot', to: '/admin/chatbot', anyOf: ['chatbot:manage', 'chatbot:view_transcripts'] },
  ] },
  { title: 'Operations', icon: Settings, items: [
    { label: 'Teams & routing', to: '/admin/teams', perm: 'teams:manage' },
    { label: 'Lead workflow', to: '/admin/lead-workflow', perm: 'leads:configure' },
    { label: 'Notifications', to: '/admin/notifications', perm: 'notifications:view' },
    { label: 'Integrations & webhooks', to: '/admin/integrations', perm: 'integrations:view' },
    { label: 'System status', to: '/admin/system', perm: 'system:view' },
    { label: 'Settings & flags', to: '/admin/settings', perm: 'settings:view' },
    { label: 'Data maintenance', to: '/admin/maintenance', perm: 'retention:view' },
  ] },
  { title: 'Security', icon: ShieldCheck, items: [
    { label: 'Staff users', to: '/admin/users', perm: 'users:view' },
    { label: 'Roles & permissions', to: '/admin/roles', perm: 'roles:view' },
    { label: 'Audit log', to: '/admin/audit', perm: 'audit:view' },
  ] },
];
export const _icons = { BarChart3, Building2, ClipboardList, Coins, Handshake, Headphones, Layers, Upload };
