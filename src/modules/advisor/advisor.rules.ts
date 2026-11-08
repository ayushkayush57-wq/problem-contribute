import { CallOutcome, LeadStatus } from '../../generated/prisma/client';

export type SlaState = 'BREACHED' | 'DUE_SOON' | 'ON_TRACK' | 'NONE';

/** Minutes-based SLA indicator shared by leads, callbacks and next actions. */
export function slaState(due: Date | null, now = new Date(), soonMinutes = 30): SlaState {
  if (!due) return 'NONE';
  const left = due.getTime() - now.getTime();
  return left < 0 ? 'BREACHED' : left < soonMinutes * 60_000 ? 'DUE_SOON' : 'ON_TRACK';
}

const SLA_ORDER: Record<SlaState, number> = { BREACHED: 0, DUE_SOON: 1, ON_TRACK: 2, NONE: 3 };
export const compareWork = (
  a: { sla: SlaState; dueAt: Date | null },
  b: { sla: SlaState; dueAt: Date | null },
): number =>
  SLA_ORDER[a.sla] - SLA_ORDER[b.sla] ||
  (a.dueAt?.getTime() ?? Infinity) - (b.dueAt?.getTime() ?? Infinity);

const MARK = '[removed]';

/**
 * Call notes must never hold OTPs, PAN, Aadhaar, card numbers or CVVs. The UI warns; this is the server-side net.
 * Returns the cleaned text and whether anything was removed.
 */
export function redactSensitive(text: string): { text: string; redacted: boolean } {
  let out = text;
  const rules: RegExp[] = [
    /\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi, // PAN
    /\b(?:\d[ -]?){13,19}\b/g, // card-shaped (before Aadhaar so 16 digits are not half-matched)
    /\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, // Aadhaar-shaped 12 digits
  ];
  for (const r of rules) out = out.replace(r, MARK);
  out = out.replace(
    /\b(otp|one[- ]time[- ](?:password|code)|verification code|passcode|cvv|cvc|pin|password)\b(\s*(?:is|was)?[\s:=-]*)([a-z0-9]{3,10})\b/gi,
    (m, k: string, sep: string, v: string) => (/\d/.test(v) ? `${k}${sep}${MARK}` : m),
  );
  return { text: out, redacted: out !== text };
}

export interface Disposition {
  /** Lead statuses to try in order; each is applied only when the workflow allows it. */
  steps: LeadStatus[];
  reason?: string;
  /** Close open next actions for the lead. */
  closeActions?: boolean;
  /** Withdraw marketing consent flag on the linked customer. */
  suppressMarketing?: boolean;
  /** Callback request outcome when the note is attached to one. */
  callback: 'ATTEMPT' | 'DONE' | 'CANCELLED';
}

/**
 * Outcome code -> what happens to the lead. Conservative: statuses a partner must assert (approved, disbursed, ...) are
 * never set from here, and CONVERTED only records the note (conversion is confirmed by the partner event).
 */
export const DISPOSITIONS: Record<CallOutcome, Disposition> = {
  CONNECTED_INTERESTED: { steps: ['CONTACTED', 'INTERESTED'], callback: 'DONE' },
  CONNECTED_NOT_INTERESTED: {
    steps: ['CONTACTED', 'LOST'],
    reason: 'Customer not interested',
    closeActions: true,
    callback: 'DONE',
  },
  CALL_BACK_LATER: { steps: ['CONTACTED', 'FOLLOW_UP_REQUIRED'], callback: 'ATTEMPT' },
  NO_ANSWER: { steps: ['CONTACT_ATTEMPTED'], callback: 'ATTEMPT' },
  WRONG_NUMBER: {
    steps: ['INVALID'],
    reason: 'Wrong number',
    closeActions: true,
    callback: 'CANCELLED',
  },
  DOCS_PENDING: { steps: ['CONTACTED', 'FOLLOW_UP_REQUIRED'], callback: 'ATTEMPT' },
  CONVERTED: { steps: [], callback: 'DONE' },
  DO_NOT_CONTACT: {
    steps: ['LOST'],
    reason: 'Customer asked not to be contacted',
    closeActions: true,
    suppressMarketing: true,
    callback: 'CANCELLED',
  },
};

/** Outcomes that need a next action date to be useful. */
export const NEEDS_NEXT_ACTION: ReadonlySet<CallOutcome> = new Set<CallOutcome>([
  'CALL_BACK_LATER',
  'DOCS_PENDING',
  'NO_ANSWER',
]);
