import { LeadStatus, Vertical } from '../../generated/prisma/client';

type S = LeadStatus;

const COMMON: Partial<Record<S, S[]>> = {
  NEW: ['CONSENT_PENDING', 'CONSENT_VERIFIED', 'INVALID'],
  CONSENT_PENDING: ['CONSENT_VERIFIED', 'INVALID', 'CLOSED'],
  CONSENT_VERIFIED: ['QUALIFIED', 'ASSIGNED', 'INVALID', 'DUPLICATE', 'CLOSED'],
  QUALIFIED: ['ASSIGNED', 'INVALID', 'DUPLICATE', 'LOST'],
  ASSIGNED: ['QUALIFIED', 'CONTACT_ATTEMPTED', 'CONTACTED', 'INVALID', 'DUPLICATE', 'LOST'],
  CONTACT_ATTEMPTED: ['CONTACTED', 'FOLLOW_UP_REQUIRED', 'INVALID', 'LOST'],
  CONTACTED: ['FOLLOW_UP_REQUIRED', 'INTERESTED', 'INVALID', 'LOST'],
  FOLLOW_UP_REQUIRED: ['CONTACT_ATTEMPTED', 'CONTACTED', 'INTERESTED', 'LOST'],
  INTERESTED: ['PARTNER_SUBMITTED', 'FOLLOW_UP_REQUIRED', 'LOST'],
  PARTNER_SUBMITTED: ['PARTNER_ACCEPTED', 'REJECTED_BY_PARTNER', 'LOST'],
  PARTNER_ACCEPTED: ['APPLICATION_STARTED', 'REJECTED_BY_PARTNER', 'LOST'],
  APPLICATION_STARTED: ['APPLICATION_COMPLETED', 'REJECTED_BY_PARTNER', 'LOST'],
  APPLICATION_COMPLETED: ['APPROVED_BY_PARTNER', 'REJECTED_BY_PARTNER', 'LOST'],
  REJECTED_BY_PARTNER: ['LOST', 'CLOSED'],
  DISBURSED: ['CONVERTED', 'CLOSED'],
  POLICY_ISSUED: ['CONVERTED', 'CLOSED'],
  CONVERTED: ['CLOSED'],
  LOST: ['FOLLOW_UP_REQUIRED', 'CLOSED'],
  INVALID: ['CLOSED'],
  DUPLICATE: ['CLOSED'],
};

/** Default transition table per vertical. Admins can replace it at runtime (stored in lead_workflow_transitions). */
export function defaultTransitions(vertical: Vertical): [LeadStatus, LeadStatus][] {
  const map: Partial<Record<S, S[]>> = { ...COMMON };
  const approvedNext: S[] =
    vertical === 'LOAN'
      ? ['DISBURSED', 'LOST']
      : vertical === 'INSURANCE'
        ? ['POLICY_ISSUED', 'LOST']
        : ['DISBURSED', 'POLICY_ISSUED', 'LOST'];
  map.APPROVED_BY_PARTNER = approvedNext;
  return Object.entries(map).flatMap(([from, tos]) =>
    (tos ?? []).map((to) => [from as S, to] as [S, S]),
  );
}

/** Statuses that assert something a third party decided. Staff cannot set them without admin evidence. */
export const TRUSTED_STATUSES: ReadonlySet<LeadStatus> = new Set<LeadStatus>([
  'PARTNER_ACCEPTED',
  'APPLICATION_STARTED',
  'APPLICATION_COMPLETED',
  'APPROVED_BY_PARTNER',
  'REJECTED_BY_PARTNER',
  'DISBURSED',
  'POLICY_ISSUED',
]);
/** Only the platform itself may set these (after an adapter confirms delivery). */
export const SYSTEM_ONLY_STATUSES: ReadonlySet<LeadStatus> = new Set<LeadStatus>([
  'PARTNER_SUBMITTED',
]);
export const REASON_REQUIRED: ReadonlySet<LeadStatus> = new Set<LeadStatus>([
  'LOST',
  'INVALID',
  'DUPLICATE',
  'REJECTED_BY_PARTNER',
]);
export const OPEN_STATUSES: LeadStatus[] = [
  'QUALIFIED',
  'ASSIGNED',
  'CONTACT_ATTEMPTED',
  'CONTACTED',
  'FOLLOW_UP_REQUIRED',
  'INTERESTED',
];
export const PRE_ASSIGNMENT: LeadStatus[] = ['NEW', 'CONSENT_VERIFIED', 'QUALIFIED'];

/** Monotonic progress used to ignore late/out-of-order partner events. */
export const PARTNER_RANK: Partial<Record<LeadStatus, number>> = {
  PARTNER_SUBMITTED: 1,
  PARTNER_ACCEPTED: 2,
  APPLICATION_STARTED: 3,
  APPLICATION_COMPLETED: 4,
  APPROVED_BY_PARTNER: 5,
  REJECTED_BY_PARTNER: 5,
  DISBURSED: 6,
  POLICY_ISSUED: 6,
  CONVERTED: 7,
};
