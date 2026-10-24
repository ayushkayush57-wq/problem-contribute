/** Pure helpers (unit-tested): lead/application transition rules, settings 202 branch, nav visibility. */

export interface Transition { from: string; to: string }
export interface TransitionOption { to: string; needsReason: boolean; needsEvidence: boolean }

export const LEAD_REASON_REQUIRED = new Set(['LOST', 'INVALID', 'DUPLICATE', 'REJECTED_BY_PARTNER']);
/** Only the platform may set these (after partner delivery). */
export const LEAD_SYSTEM_ONLY = new Set(['PARTNER_SUBMITTED']);
/** Need leads:override_partner_status + evidence (>=10 chars). */
export const LEAD_TRUSTED = new Set(['PARTNER_ACCEPTED', 'APPLICATION_STARTED', 'APPLICATION_COMPLETED', 'APPROVED_BY_PARTNER', 'REJECTED_BY_PARTNER', 'DISBURSED', 'POLICY_ISSUED']);

/** Options a staff member may pick from the live per-vertical table. Invalid moves are simply not offered. */
export function leadTransitionOptions(table: Transition[], from: string, opts: { canOverride: boolean }): TransitionOption[] {
  const seen = new Set<string>();
  const out: TransitionOption[] = [];
  for (const t of table) {
    if (t.from !== from || t.to === from || seen.has(t.to)) continue;
    if (LEAD_SYSTEM_ONLY.has(t.to)) continue;
    const trusted = LEAD_TRUSTED.has(t.to);
    if (trusted && !opts.canOverride) continue;
    seen.add(t.to);
    out.push({ to: t.to, needsReason: LEAD_REASON_REQUIRED.has(t.to), needsEvidence: trusted });
  }
  return out;
}

/** Application transition table from the contract (sec. 4). */
export const APPLICATION_TRANSITIONS: Record<string, string[]> = {
  STARTED: ['DOCUMENTS_PENDING', 'SUBMITTED', 'CANCELLED', 'EXPIRED', 'REJECTED', 'APPROVED'],
  DOCUMENTS_PENDING: ['STARTED', 'SUBMITTED', 'CANCELLED', 'EXPIRED'],
  SUBMITTED: ['UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED', 'DOCUMENTS_PENDING'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED', 'DOCUMENTS_PENDING', 'CANCELLED'],
  APPROVED: ['DISBURSED', 'POLICY_ISSUED', 'CANCELLED', 'COMPLETED'],
  DISBURSED: ['COMPLETED'],
  POLICY_ISSUED: ['COMPLETED'],
};
const APP_TRUSTED = new Set(['SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'DISBURSED', 'POLICY_ISSUED', 'COMPLETED']);
export interface AppOption { to: string; needsEvidence: boolean; needsRejectionReason: boolean }
export function applicationTransitionOptions(from: string, opts: { canOverride: boolean }): AppOption[] {
  return (APPLICATION_TRANSITIONS[from] ?? [])
    .filter((to) => !APP_TRUSTED.has(to) || opts.canOverride)
    .map((to) => ({ to, needsEvidence: APP_TRUSTED.has(to), needsRejectionReason: to === 'REJECTED' }));
}

export type SettingUpdateResult = { kind: 'applied' } | { kind: 'pending'; approvalId: string };
/** PUT /admin/settings/:key: HTTP 202 `{applied:false, approvalId}` means maker-checker, not applied. */
export function parseSettingResponse(status: number, body: unknown): SettingUpdateResult {
  const d = (body && typeof body === 'object' && 'data' in body ? (body as { data: unknown }).data : body) as { applied?: boolean; approvalId?: string } | null | undefined;
  if (status === 202 || d?.applied === false) return { kind: 'pending', approvalId: d?.approvalId ?? '' };
  return { kind: 'applied' };
}

export interface NavLike { perm?: string | string[]; to: string; label: string }
export function visibleNav<G extends { items: NavLike[] }>(groups: G[], can: (p: string | string[]) => boolean): G[] {
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => !i.perm || can(i.perm)) })).filter((g) => g.items.length);
}

export const shortId = (id: string | null | undefined) => (id ? id.slice(0, 8) : '—');

/** Is the SLA at risk: due within `soonMs`, uncontacted and not already breached. */
export function slaState(l: { slaDueAt: string | null; slaBreachedAt: string | null; firstContactAt: string | null }, now = Date.now(), soonMs = 10 * 60_000): 'breached' | 'at-risk' | 'ok' | 'met' | 'none' {
  if (l.slaBreachedAt) return 'breached';
  if (l.firstContactAt) return 'met';
  if (!l.slaDueAt) return 'none';
  const due = new Date(l.slaDueAt).getTime();
  if (due < now) return 'breached';
  return due - now <= soonMs ? 'at-risk' : 'ok';
}

/** Documented default table (contract sec. 4). Used only when the live table is not readable (GET needs leads:configure). */
export function defaultLeadTransitions(vertical: string): Transition[] {
  const m: Record<string, string[]> = {
    NEW: ['CONSENT_PENDING', 'CONSENT_VERIFIED', 'INVALID'], CONSENT_PENDING: ['CONSENT_VERIFIED', 'INVALID', 'CLOSED'],
    CONSENT_VERIFIED: ['QUALIFIED', 'ASSIGNED', 'INVALID', 'DUPLICATE', 'CLOSED'], QUALIFIED: ['ASSIGNED', 'INVALID', 'DUPLICATE', 'LOST'],
    ASSIGNED: ['QUALIFIED', 'CONTACT_ATTEMPTED', 'CONTACTED', 'INVALID', 'DUPLICATE', 'LOST'], CONTACT_ATTEMPTED: ['CONTACTED', 'FOLLOW_UP_REQUIRED', 'INVALID', 'LOST'],
    CONTACTED: ['FOLLOW_UP_REQUIRED', 'INTERESTED', 'INVALID', 'LOST'], FOLLOW_UP_REQUIRED: ['CONTACT_ATTEMPTED', 'CONTACTED', 'INTERESTED', 'LOST'],
    INTERESTED: ['PARTNER_SUBMITTED', 'FOLLOW_UP_REQUIRED', 'LOST'], PARTNER_SUBMITTED: ['PARTNER_ACCEPTED', 'REJECTED_BY_PARTNER', 'LOST'],
    PARTNER_ACCEPTED: ['APPLICATION_STARTED', 'REJECTED_BY_PARTNER', 'LOST'], APPLICATION_STARTED: ['APPLICATION_COMPLETED', 'REJECTED_BY_PARTNER', 'LOST'],
    APPLICATION_COMPLETED: ['APPROVED_BY_PARTNER', 'REJECTED_BY_PARTNER', 'LOST'],
    APPROVED_BY_PARTNER: vertical === 'LOAN' ? ['DISBURSED', 'LOST'] : vertical === 'INSURANCE' ? ['POLICY_ISSUED', 'LOST'] : ['DISBURSED', 'POLICY_ISSUED', 'LOST'],
    REJECTED_BY_PARTNER: ['LOST', 'CLOSED'], DISBURSED: ['CONVERTED', 'CLOSED'], POLICY_ISSUED: ['CONVERTED', 'CLOSED'], CONVERTED: ['CLOSED'],
    LOST: ['FOLLOW_UP_REQUIRED', 'CLOSED'], INVALID: ['CLOSED'], DUPLICATE: ['CLOSED'],
  };
  return Object.entries(m).flatMap(([from, tos]) => tos.map((to) => ({ from, to })));
}
