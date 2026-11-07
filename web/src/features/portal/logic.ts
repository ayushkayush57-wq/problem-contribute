import type { Category, Channel, NotificationPref, PortalCampaign, PublisherStatus, Summary, ConversionType } from './types';

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
/** Affiliate sub-IDs: opaque tags echoed back on the landing URL and in postbacks. */
export const SUB_KEYS = ['sub1', 'sub2', 'sub3'] as const;
export const UTM_RE = /^[A-Za-z0-9_.-]{1,60}$/;

/** Returns an error per offending key. Empty values are ignored (they are simply not sent). */
export function validateUtm(values: Record<string, string>): Record<string, string> {
  const errs: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    if (![...UTM_KEYS, ...SUB_KEYS].includes(k as never)) { errs[k] = 'Not an allowed UTM parameter'; continue; }
    const t = v.trim();
    if (t && !UTM_RE.test(t)) errs[k] = 'Use 1-60 letters, digits, dot, dash or underscore';
  }
  return errs;
}
export function cleanUtm(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
}

export type LinkState = 'ACTIVE' | 'EXPIRED' | 'REVOKED';
/** Expiry is not reflected in the API status; compute it from expiresAt. */
export function linkState(l: { status: string; expiresAt: string | null }, now: number = Date.now()): LinkState {
  if (l.status !== 'ACTIVE') return 'REVOKED';
  if (l.expiresAt) { const t = Date.parse(l.expiresAt); if (!Number.isNaN(t) && t <= now) return 'EXPIRED'; }
  return 'ACTIVE';
}
/** `local` is a datetime-local string. Returns an error message or null. */
export function validateExpiry(local: string, campaignEndsAt: string | undefined, now: number = Date.now()): string | null {
  if (!local) return null;
  const t = new Date(local).getTime();
  if (Number.isNaN(t)) return 'Enter a valid date and time';
  if (t <= now) return 'Expiry must be in the future';
  if (campaignEndsAt && t > Date.parse(campaignEndsAt)) return 'A link cannot outlive the campaign';
  return null;
}

export const OPEN_PAYOUT = ['REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'PROCESSING'];
function toBig(v: string | undefined): bigint { try { return BigInt(v ?? '0'); } catch { return 0n; } }
export interface PayoutGateInput { publisherStatus?: PublisherStatus; payableMinor?: string; profileVerification?: string | null; payouts?: { status: string }[]; acknowledged: boolean }
/** blockers explain why the request cannot be opened; canSubmit additionally needs the acknowledgement. The minimum threshold is enforced by the server only. */
export function payoutGate(i: PayoutGateInput): { blockers: string[]; canOpen: boolean; canSubmit: boolean } {
  const blockers: string[] = [];
  if (i.publisherStatus !== 'ACTIVE') blockers.push('Your account must be Active to request a payout.');
  const payable = toBig(i.payableMinor);
  if (payable <= 0n) blockers.push('You have no payable balance.');
  if (!i.profileVerification) blockers.push('Add your payout details first.');
  else if (i.profileVerification !== 'VERIFIED') blockers.push('Your payout details are not verified yet.');
  if ((i.payouts ?? []).some((p) => OPEN_PAYOUT.includes(p.status))) blockers.push('You already have a payout in progress.');
  const canOpen = blockers.length === 0;
  return { blockers, canOpen, canSubmit: canOpen && i.acknowledged };
}

export const maskLast4 = (last4: string) => `•••• ${last4}`;

export function mergePrefs(rows: NotificationPref[] | undefined): Record<`${Channel}:${Category}`, boolean> {
  const out = {} as Record<`${Channel}:${Category}`, boolean>;
  for (const ch of ['EMAIL', 'SMS', 'WHATSAPP'] as Channel[]) for (const cat of ['TRANSACTIONAL', 'MARKETING'] as Category[]) out[`${ch}:${cat}`] = true; // absent row = enabled
  for (const r of rows ?? []) out[`${r.channel}:${r.category}`] = r.enabled;
  return out;
}

export interface CampaignAction { kind: 'apply' | 'accept' | 'none'; label: string; note?: string }
export function campaignAction(c: Pick<PortalCampaign, 'myParticipation'>, canAct: boolean): CampaignAction {
  const s = c.myParticipation?.status;
  if (s === 'APPLIED') return { kind: 'none', label: 'Application pending', note: 'Awaiting admin approval.' };
  if (s === 'APPROVED') return { kind: 'none', label: 'Approved', note: 'You can generate links for this campaign.' };
  if (s === 'REJECTED' || s === 'REMOVED') return { kind: 'none', label: s === 'REJECTED' ? 'Not approved' : 'Removed', note: 'You cannot re-apply to this campaign.' };
  if (!canAct) return { kind: 'none', label: s === 'INVITED' ? 'Accept invitation' : 'Apply', note: 'Your account must be Active to apply.' };
  return s === 'INVITED' ? { kind: 'accept', label: 'Accept invitation' } : { kind: 'apply', label: 'Apply to promote' };
}

export const CONVERSION_LABEL: Record<ConversionType, string> = { LEAD: 'Lead', QUALIFIED_LEAD: 'Qualified lead', APPLICATION: 'Application', PARTNER_CONFIRMED: 'Partner confirmed', DISBURSED_OR_ISSUED: 'Disbursed / issued' };
export const CONVERSION_ORDER: ConversionType[] = ['LEAD', 'QUALIFIED_LEAD', 'APPLICATION', 'PARTNER_CONFIRMED', 'DISBURSED_OR_ISSUED'];
export function funnelData(s: Summary | undefined) {
  return CONVERSION_ORDER.map((t) => ({ type: CONVERSION_LABEL[t], valid: s?.conversions?.[t]?.valid ?? 0, rejected: s?.conversions?.[t]?.rejected ?? 0, reversed: s?.conversions?.[t]?.reversed ?? 0 }));
}

export const STATUS_INFO: Record<PublisherStatus, { title: string; body: string; tone: 'success' | 'warning' | 'danger' | 'info' }> = {
  REGISTERED: { title: 'Registered', body: 'Your account exists but has not entered verification yet.', tone: 'info' },
  VERIFICATION_PENDING: { title: 'Verification pending', body: 'We received your application. Our team must verify your details before review. You can browse campaigns but cannot generate links yet.', tone: 'warning' },
  UNDER_REVIEW: { title: 'Under review', body: 'Our team is reviewing your application. You cannot generate links or request payouts until you are Active.', tone: 'warning' },
  APPROVED: { title: 'Approved, activation pending', body: 'Your application is approved. Link generation and payouts switch on once your account is activated.', tone: 'info' },
  ACTIVE: { title: 'Active', body: 'Your account is live: you can apply to campaigns, generate links and request payouts.', tone: 'success' },
  SUSPENDED: { title: 'Suspended', body: 'You can sign in and read reports, but cannot apply, create links or request payouts. Your existing tracking links were revoked and will not come back automatically. Contact support for details.', tone: 'danger' },
  REJECTED: { title: 'Not approved', body: 'Your application was not approved. Contact support if you think this is a mistake.', tone: 'danger' },
  TERMINATED: { title: 'Terminated', body: 'Your partnership has ended. Contact support for questions.', tone: 'danger' },
};

/** Default dashboard range: last 30 days, as yyyy-mm-dd (UTC). */
export function defaultRange(now: Date = new Date()) {
  const to = now.toISOString().slice(0, 10);
  const from = new Date(now.getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}
export function rangeToQuery(from: string, to: string) {
  return { from: `${from}T00:00:00.000Z`, to: `${to}T23:59:59.999Z` };
}
export function rangeError(from: string, to: string): string | null {
  if (!from || !to) return 'Choose both dates';
  const f = Date.parse(`${from}T00:00:00Z`), t = Date.parse(`${to}T23:59:59Z`);
  if (Number.isNaN(f) || Number.isNaN(t)) return 'Invalid date';
  if (f >= t) return 'Start must be before end';
  if (t - f > 366 * 86_400_000) return 'Range cannot exceed 366 days';
  return null;
}
