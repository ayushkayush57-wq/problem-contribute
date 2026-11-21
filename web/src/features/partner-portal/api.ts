import { get, http, page, post } from '@/lib/api/client';
import type {
  ApiKey,
  Dashboard,
  Delivery,
  FeedRun,
  Invoice,
  InvoiceDetail,
  LeadDoc,
  NewApiKey,
  PartnerLead,
  PartnerLeadDetail,
  PartnerMe,
  PartnerProduct,
  Recon,
  Revealed,
  SlaView,
  StatementRow,
  TeamMember,
  WebhookInfo,
} from './types';

export const qk = {
  me: ['partner', 'me'] as const,
  dashboard: (p: object) => ['partner', 'dashboard', p] as const,
  leads: (p: object) => ['partner', 'leads', p] as const,
  lead: (ref: string) => ['partner', 'lead', ref] as const,
  docs: (ref: string) => ['partner', 'lead', ref, 'docs'] as const,
  sla: ['partner', 'sla'] as const,
  products: ['partner', 'products'] as const,
  feeds: (p: object) => ['partner', 'feeds', p] as const,
  feed: (id: string) => ['partner', 'feed', id] as const,
  keys: ['partner', 'keys'] as const,
  webhook: ['partner', 'webhook'] as const,
  deliveries: (p: object) => ['partner', 'deliveries', p] as const,
  invoices: (p: object) => ['partner', 'invoices', p] as const,
  invoice: (id: string) => ['partner', 'invoice', id] as const,
  statements: (p: object) => ['partner', 'statements', p] as const,
  team: ['partner', 'team'] as const,
};

export const fetchMe = () => get<PartnerMe>('/partner/me');
export const fetchDashboard = (p: { from?: string; to?: string }) =>
  get<Dashboard>('/partner/dashboard', p);
export const fetchLeads = (p: Record<string, unknown>) => page<PartnerLead>('/partner/leads', p);
export const fetchLead = (ref: string) => get<PartnerLeadDetail>(`/partner/leads/${ref}`);
export const reportStatus = (
  ref: string,
  body: {
    type: string;
    reason?: string;
    partnerRef?: string;
    evidence?: string;
    amountMinor?: number;
    idempotencyKey: string;
  },
) => post<{ result: string; status: string }>(`/partner/leads/${ref}/status`, body);
export const revealContact = (ref: string) => post<Revealed>(`/partner/leads/${ref}/reveal`);
export const fetchDocs = (ref: string) =>
  get<{ items: LeadDoc[]; shared: boolean }>(`/partner/leads/${ref}/documents`);
export const docUrl = (ref: string, id: string) =>
  post<{ url: string; expiresInSeconds: number }>(`/partner/leads/${ref}/documents/${id}/url`);
export const fetchSla = () => get<SlaView>('/partner/sla');
export const fetchProducts = () => get<PartnerProduct[]>('/partner/products');

export const fetchFeeds = (p: Record<string, unknown>) => page<FeedRun>('/partner/feeds', p);
export const fetchFeed = (id: string) => get<FeedRun>(`/partner/feeds/${id}`);
export const uploadFeed = (csv: string) => post<FeedRun>('/partner/feeds', { csv });
export async function fetchFeedTemplate(): Promise<string> {
  const r = await http.get<string>('/partner/feeds/template', {
    responseType: 'text',
    transformResponse: [(d: unknown) => d],
  });
  return String(r.data);
}

export const fetchKeys = () => get<ApiKey[]>('/partner/api-keys');
export const createKey = (body: { name: string; scopes: string[] }) =>
  post<NewApiKey>('/partner/api-keys', body);
export const revokeKey = (id: string) => post<{ ok: boolean }>(`/partner/api-keys/${id}/revoke`);
export const fetchWebhook = () => get<WebhookInfo>('/partner/webhook');
export const fetchDeliveries = (p: Record<string, unknown>) =>
  page<Delivery>('/partner/webhook/deliveries', p);
export const replayDelivery = (id: string) =>
  post<{ result: string }>(`/partner/webhook/deliveries/${id}/replay`);

export const fetchInvoices = (p: Record<string, unknown>) => page<Invoice>('/partner/invoices', p);
export const fetchInvoice = (id: string) => get<InvoiceDetail>(`/partner/invoices/${id}`);
export const disputeInvoice = (id: string) =>
  post<{ ok: boolean }>(`/partner/invoices/${id}/dispute`);
/** HTML print view sits behind Bearer auth, so it is fetched with the client and opened from a blob URL. */
export async function openPrintView(path: string): Promise<void> {
  const r = await http.get<string>(path, {
    responseType: 'text',
    transformResponse: [(d: unknown) => d],
    headers: { Accept: 'text/html' },
  });
  const url = URL.createObjectURL(new Blob([String(r.data)], { type: 'text/html' }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export const fetchStatements = (p: Record<string, unknown>) =>
  page<StatementRow>('/partner/statements', p);
export const uploadStatement = (period: string, csv: string) =>
  post<Recon>('/partner/statements', { period, csv });
export const fetchRecon = (id: string) => get<Recon>(`/partner/statements/${id}`);

export const fetchTeam = () => get<TeamMember[]>('/partner/users');
export const inviteMember = (body: { email: string; fullName: string; role: 'OPS' | 'VIEWER' }) =>
  post<{ id: string }>('/partner/users', body);
export const disableMember = (id: string) => post<{ ok: boolean }>(`/partner/users/${id}/disable`);
