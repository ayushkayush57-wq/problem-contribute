import { useQuery } from '@tanstack/react-query';
import { get, page, post, put, patch, del } from '@/lib/api/client';
import type * as T from './types';

type Q = Record<string, unknown>;
export const K = {
  publishers: ['growth', 'publishers'] as const,
  campaigns: ['growth', 'campaigns'] as const,
  conversions: ['growth', 'conversions'] as const,
  commissions: ['growth', 'commissions'] as const,
  rules: ['growth', 'rules'] as const,
  payouts: ['growth', 'payouts'] as const,
  approvals: ['growth', 'approvals'] as const,
  finance: ['growth', 'finance'] as const,
};
const A = '/admin';

// Publishers
export const listPublishers = (q: Q) => page<T.Publisher>(`${A}/publishers`, q);
export const getPublisher = (id: string) => get<T.PublisherDetail>(`${A}/publishers/${id}`);
export const upsertVerification = (id: string, body: { kind: T.VerificationKind; status: T.VerificationStatus; reference?: string; notes?: string }) => post<T.Verification>(`${A}/publishers/${id}/verifications`, body);
export const publisherAction = (id: string, action: string, reason?: string) => post<T.Publisher>(`${A}/publishers/${id}/${action}`, reason !== undefined ? { reason } : undefined);
export const getPublisherLedger = (id: string) => get<T.PublisherLedger>(`${A}/publishers/${id}/ledger`);
export const verifyPayoutProfile = (publisherId: string, verdict: 'VERIFIED' | 'REJECTED') => post<{ ok: true }>(`${A}/payout-profiles/${publisherId}/verify`, { verdict });

export const getPayoutProfile = (publisherId: string) => get<T.PayoutProfileView>(`${A}/payout-profiles/${publisherId}`);

// Campaigns
export const listCampaigns = (q: Q) => page<T.Campaign>(`${A}/campaigns`, q);
export const getCampaign = (id: string) => get<T.CampaignDetail>(`${A}/campaigns/${id}`);
export const createCampaign = (body: Q) => post<T.Campaign>(`${A}/campaigns`, body);
export const updateCampaign = (id: string, body: Q) => patch<T.Campaign>(`${A}/campaigns/${id}`, body);
export const setCampaignProducts = (id: string, productIds: string[]) => put<{ ok: true }>(`${A}/campaigns/${id}/products`, { productIds });
export const addLandingPage = (id: string, body: { path: string; label: string }) => post<T.LandingPage>(`${A}/campaigns/${id}/landing-pages`, body);
export const addCreative = (id: string, body: { kind: T.Creative['kind']; title: string; ref: string; approved?: boolean }) => post<T.Creative>(`${A}/campaigns/${id}/creatives`, body);
export const campaignAction = (id: string, action: string, reason?: string) => post<T.Campaign>(`${A}/campaigns/${id}/${action}`, reason ? { reason } : undefined);
export const listParticipants = (id: string) => get<T.Participant[]>(`${A}/campaigns/${id}/participants`);
export const inviteParticipant = (id: string, body: { publisherId: string; terms?: Q }) => post<unknown>(`${A}/campaigns/${id}/participants`, body);
export const decideParticipant = (pid: string, body: { decision: 'APPROVED' | 'REJECTED' | 'REMOVED'; terms?: Q }) => post<unknown>(`${A}/campaigns/participants/${pid}/decision`, body);
export const reviewContent = (sid: string, body: { verdict: T.SubmissionVerdict; notes?: string }) => post<{ ok: true }>(`${A}/campaigns/content/${sid}/review`, body);
export const revokeLink = (linkId: string) => del<{ ok: true }>(`${A}/campaigns/links/${linkId}`);
export const listCampaignLinks = (id: string, q: Q) => page<T.TrackingLinkRow>(`${A}/campaigns/${id}/links`, q);
export const listProducts = (q: Q) => page<T.ProductRow>(`${A}/products`, q);

// Conversions / attribution
export const listConversions = (q: Q) => page<T.Conversion>(`${A}/conversions`, q);
export const reverseConversion = (id: string, reason: string) => post<{ reversed: number }>(`${A}/conversions/${id}/reverse`, { reason });
export const getAttribution = (leadId: string) => get<T.AttributionLookup>(`${A}/attribution/${leadId}`);
export const getAttributionReport = (q: Q) => get<Record<string, unknown>>(`${A}/attribution-report`, q);

// Commissions
export const listCommissions = (q: Q) => page<T.Commission>(`${A}/commissions`, q);
export const getCommission = (id: string) => get<T.CommissionDetail>(`${A}/commissions/${id}`);
export const commissionAction = (id: string, action: 'validate' | 'recalculate') => post<T.Commission>(`${A}/commissions/${id}/${action}`);
export const rejectCommission = (id: string, reason: string) => post<{ ok: true }>(`${A}/commissions/${id}/reject`, { reason });
export const listRules = () => get<T.CommissionRule[]>(`${A}/commission-rules`);
export const proposeRule = (body: Q) => post<T.ApprovalAck>(`${A}/commission-rules`, body);
export const endRule = (id: string, at: string) => post<{ ok: true }>(`${A}/commission-rules/${id}/end`, { at });
export const proposeAdjustment = (body: { publisherId: string; amountMinor: number; bucket: 'PENDING' | 'PAYABLE'; reason: string }) => post<T.ApprovalAck>(`${A}/commission-adjustments`, body);

// Finance
export const getLiability = () => get<T.Liability>(`${A}/finance/liability`);
export const runReconciliation = () => get<T.Reconciliation>(`${A}/finance/reconciliation`);

// Payouts
export const listPayouts = (q: Q) => page<T.Payout>(`${A}/payouts`, q);
export const payoutAction = (id: string, action: 'review' | 'approve' | 'reject' | 'retry-dispatch', body?: Q) => post<unknown>(`${A}/payouts/${id}/${action}`, body);
export const runBatch = (payoutIds: string[]) => post<T.BatchResult>(`${A}/payout-batches`, { payoutIds });

// Approvals
export const listApprovals = (q: Q) => page<T.ApprovalRequest>(`${A}/approvals`, q);
export const getApproval = (id: string) => get<T.ApprovalRequest>(`${A}/approvals/${id}`);
export const approvalAction = (id: string, action: 'approve' | 'reject' | 'cancel', body?: Q) => post<unknown>(`${A}/approvals/${id}/${action}`, body);

/** Name lookups: client-side join over the first 100 rows (the API omits names). Falls back to short ids. */
export function useNameLookups() {
  const pubs = useQuery({ queryKey: [...K.publishers, 'lookup'], queryFn: () => listPublishers({ pageSize: 100 }), staleTime: 5 * 60_000 });
  const cmps = useQuery({ queryKey: [...K.campaigns, 'lookup'], queryFn: () => listCampaigns({ pageSize: 100 }), staleTime: 5 * 60_000 });
  const pm = new Map((pubs.data?.items ?? []).map((p) => [p.id, p.displayName]));
  const cm = new Map((cmps.data?.items ?? []).map((c) => [c.id, `${c.name} (${c.code})`]));
  return {
    publisher: (id: string | null | undefined) => (id ? pm.get(id) ?? shortId(id) : '—'),
    campaign: (id: string | null | undefined) => (id ? cm.get(id) ?? shortId(id) : '—'),
    publishers: pubs.data?.items ?? [], campaigns: cmps.data?.items ?? [],
  };
}
export const shortId = (id: string) => `${id.slice(0, 8)}…`;
