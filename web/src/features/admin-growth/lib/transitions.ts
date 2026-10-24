import type { CampaignStatus, PayoutStatus, PublisherStatus } from '../types';

export type PublisherAction = 'start-review' | 'approve' | 'reject' | 'activate' | 'suspend' | 'terminate';
export const PUBLISHER_ACTION_PERM: Record<PublisherAction, string> = {
  'start-review': 'publishers:review', approve: 'publishers:approve', reject: 'publishers:approve', activate: 'publishers:approve', suspend: 'publishers:suspend', terminate: 'publishers:suspend',
};
export const PUBLISHER_NEEDS_REASON: PublisherAction[] = ['reject', 'suspend', 'terminate'];
const PUB: Partial<Record<PublisherStatus, PublisherAction[]>> = {
  VERIFICATION_PENDING: ['start-review', 'reject'],
  UNDER_REVIEW: ['approve', 'reject'],
  APPROVED: ['activate', 'suspend', 'terminate'],
  ACTIVE: ['suspend', 'terminate'],
  SUSPENDED: ['activate', 'terminate'],
};
export const legalPublisherActions = (s: PublisherStatus): PublisherAction[] => PUB[s] ?? [];
/** Verification upserts are refused for closed publishers (REJECTED/TERMINATED). */
export const canEditVerifications = (s: PublisherStatus) => s !== 'REJECTED' && s !== 'TERMINATED';

export type CampaignAction = 'submit' | 'approve' | 'send-back' | 'pause' | 'resume' | 'cancel' | 'archive';
export const CAMPAIGN_ACTION_PERM: Record<CampaignAction, string> = {
  submit: 'campaigns:create', approve: 'campaigns:approve', 'send-back': 'campaigns:approve', pause: 'campaigns:edit', resume: 'campaigns:edit', cancel: 'campaigns:edit', archive: 'campaigns:edit',
};
const CMP: Partial<Record<CampaignStatus, CampaignAction[]>> = {
  DRAFT: ['submit', 'cancel'],
  PENDING_APPROVAL: ['approve', 'send-back', 'cancel'],
  SCHEDULED: ['pause', 'cancel'],
  ACTIVE: ['pause', 'cancel'],
  PAUSED: ['resume', 'cancel'],
  COMPLETED: ['archive'],
  CANCELLED: ['archive'],
};
export const legalCampaignActions = (s: CampaignStatus): CampaignAction[] => CMP[s] ?? [];
export const isCampaignEditable = (s: CampaignStatus) => s === 'DRAFT';
export const isCampaignClosed = (s: CampaignStatus) => s === 'COMPLETED' || s === 'CANCELLED' || s === 'ARCHIVED';

export type PayoutAction = 'review' | 'approve' | 'reject' | 'retry-dispatch';
export const PAYOUT_ACTION_PERM: Record<PayoutAction, string> = { review: 'payouts:review', approve: 'payouts:approve', reject: 'payouts:review', 'retry-dispatch': 'payouts:execute' };
const PAY: Partial<Record<PayoutStatus, PayoutAction[]>> = {
  REQUESTED: ['review', 'reject'],
  UNDER_REVIEW: ['approve', 'reject'],
  APPROVED: ['reject'],
  PROCESSING: ['retry-dispatch'],
};
export const legalPayoutActions = (s: PayoutStatus): PayoutAction[] => PAY[s] ?? [];
/** Only APPROVED payouts can be dispatched in a batch. */
export const isBatchSelectable = (s: PayoutStatus) => s === 'APPROVED';
/** A batch item that succeeded without a providerRef has an unknown dispatch outcome. */
export const isUnknownOutcome = (r: { ok: boolean; providerRef?: string }) => r.ok && !r.providerRef;

/** Pre-flight readiness shown before submit; mirrors the server's submit prerequisites (the server stays authoritative). */
export function campaignReadiness(c: { complianceNotes: string | null; endsAt: string; startsAt: string; budgetMinor: string | null; committedMinor: string }, counts: { products: number; landingPages: number }, now = new Date()): { problems: string[]; warnings: string[] } {
  const problems: string[] = []; const warnings: string[] = [];
  if (counts.products < 1) problems.push('Select at least one product.');
  if (counts.landingPages < 1) problems.push('Add at least one landing page.');
  if (!c.complianceNotes?.trim()) problems.push('Compliance notes are required.');
  const ends = new Date(c.endsAt); const starts = new Date(c.startsAt);
  if (Number.isNaN(ends.getTime()) || ends <= now) problems.push('End date must be in the future.');
  if (!Number.isNaN(ends.getTime()) && !Number.isNaN(starts.getTime()) && ends <= starts) problems.push('End date must be after the start date.');
  if (c.budgetMinor && /^\d+$/.test(c.budgetMinor) && /^\d+$/.test(c.committedMinor)) {
    const b = BigInt(c.budgetMinor); const m = BigInt(c.committedMinor);
    if (b > 0n && m >= b) warnings.push('Budget is exhausted: new commissions will be rejected as BUDGET_EXHAUSTED.');
    else if (b > 0n && m * 10n >= b * 9n) warnings.push('More than 90% of the budget is committed.');
  }
  return { problems, warnings };
}
