import type { TrackingLinkRow } from '../types';

export type LinkState = 'ACTIVE' | 'EXPIRED' | 'REVOKED';

/** Display state of a tracking link. Expiry is derived from `expiresAt`; the server stores only ACTIVE/REVOKED. */
export function linkState(l: Pick<TrackingLinkRow, 'status' | 'expiresAt'>, now: number = Date.now()): LinkState {
  if (l.status === 'REVOKED') return 'REVOKED';
  if (l.expiresAt && new Date(l.expiresAt).getTime() <= now) return 'EXPIRED';
  return 'ACTIVE';
}
/** The server only revokes links whose stored status is ACTIVE (an expired-but-ACTIVE link can still be revoked). */
export const canRevokeLink = (l: Pick<TrackingLinkRow, 'status'>) => l.status === 'ACTIVE';
