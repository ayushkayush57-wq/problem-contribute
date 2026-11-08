import {
  AaConsentStatus,
  KycStatus,
  MandateStatus,
  SignStatus,
} from '../../generated/prisma/client';

/**
 * Persisted state machines for the application journey. A transition not listed here is refused (or reported STALE
 * when it arrives from a webhook), so replays and out-of-order events can never move a record backwards.
 */
export const KYC_TRANSITIONS: Record<KycStatus, KycStatus[]> = {
  PENDING: ['IN_PROGRESS', 'VERIFIED', 'FAILED', 'EXPIRED'],
  IN_PROGRESS: ['VERIFIED', 'FAILED', 'EXPIRED'],
  VERIFIED: ['EXPIRED'],
  FAILED: [],
  EXPIRED: [],
};

export const SIGN_TRANSITIONS: Record<SignStatus, SignStatus[]> = {
  PENDING: ['SENT', 'FAILED', 'EXPIRED'],
  SENT: ['SIGNED', 'DECLINED', 'EXPIRED', 'FAILED'],
  SIGNED: [],
  DECLINED: [],
  EXPIRED: [],
  FAILED: [],
};

export const MANDATE_TRANSITIONS: Record<MandateStatus, MandateStatus[]> = {
  PENDING: ['REGISTERED', 'ACTIVE', 'FAILED', 'CANCELLED'],
  REGISTERED: ['ACTIVE', 'FAILED', 'CANCELLED'],
  ACTIVE: ['CANCELLED'],
  FAILED: [],
  CANCELLED: [],
};

export const AA_TRANSITIONS: Record<AaConsentStatus, AaConsentStatus[]> = {
  PENDING: ['ACTIVE', 'REJECTED', 'REVOKED', 'EXPIRED'],
  ACTIVE: ['REVOKED', 'EXPIRED'],
  REJECTED: [],
  REVOKED: [],
  EXPIRED: [],
};

export function canMove<S extends string>(table: Record<S, S[]>, from: S, to: S): boolean {
  return table[from].includes(to);
}

/** Application statuses in which journey steps may still be started or advanced. */
export const OPEN_APP_STATUSES = new Set([
  'STARTED',
  'DOCUMENTS_PENDING',
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
]);
