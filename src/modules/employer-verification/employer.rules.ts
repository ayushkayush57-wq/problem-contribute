/** Pure rules for employer verification (unit tested). */
export const CUSTOMER_METHODS = ['HR_EMAIL', 'PAYSLIP', 'BANK_CREDIT', 'EPFO', 'GST'] as const;
export const STAFF_METHODS = [...CUSTOMER_METHODS, 'MANUAL_CALL'] as const;

export type EmployerStatus = 'PENDING' | 'IN_PROGRESS' | 'VERIFIED' | 'FAILED' | 'WAIVED';
export const OPEN_STATUSES: EmployerStatus[] = ['PENDING', 'IN_PROGRESS'];

export const EMPLOYER_TRANSITIONS: Record<EmployerStatus, EmployerStatus[]> = {
  PENDING: ['IN_PROGRESS', 'VERIFIED', 'FAILED', 'WAIVED'],
  IN_PROGRESS: ['VERIFIED', 'FAILED', 'WAIVED'],
  VERIFIED: [],
  FAILED: [],
  WAIVED: [],
};
export const canMove = (from: EmployerStatus, to: EmployerStatus): boolean =>
  EMPLOYER_TRANSITIONS[from].includes(to);

/** Lower-cased, punctuation-free, single-spaced name for matching / grouping. */
export function normalizeEmployer(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Evidence is an opaque pointer, never free text or a URL. */
export const EVIDENCE_RE = /^[A-Za-z0-9][A-Za-z0-9_:.-]{2,79}$/;

export type DecisionCheck = { ok: true } | { ok: false; message: string };
/** VERIFIED needs a method and evidence; FAILED and WAIVED need a reason (shown to the customer). */
export function checkDecision(d: {
  to: EmployerStatus;
  method?: string;
  currentMethod: string;
  evidenceRef?: string;
  note?: string;
}): DecisionCheck {
  if (d.to === 'VERIFIED') {
    if (!d.evidenceRef) return { ok: false, message: 'Evidence reference is required to verify' };
    if (!EVIDENCE_RE.test(d.evidenceRef))
      return { ok: false, message: 'Evidence reference must be an opaque id, not free text' };
  }
  if ((d.to === 'FAILED' || d.to === 'WAIVED') && !d.note?.trim())
    return { ok: false, message: 'A note is required when failing or waiving' };
  if (d.to === 'WAIVED' && d.method)
    return { ok: false, message: 'A waiver has no verification method' };
  return { ok: true };
}

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}
