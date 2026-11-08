/**
 * Pure reminder rules (no I/O) so they can be unit tested. All calendar logic is in IST (UTC+05:30) because EMI days
 * and policy end dates are dates in the customer's local calendar, not instants.
 */
export const REMINDER_KINDS = ['EMI_DUE', 'POLICY_RENEWAL', 'PREMIUM_DUE', 'DOC_EXPIRY'] as const;
export type ReminderKindName = (typeof REMINDER_KINDS)[number];
export const REMINDER_CHANNELS = ['SMS', 'EMAIL', 'PUSH', 'WHATSAPP'] as const;
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number];

export const DEFAULT_LEAD_DAYS: Record<ReminderKindName, number[]> = {
  EMI_DUE: [3, 1],
  POLICY_RENEWAL: [30, 15, 7, 1],
  PREMIUM_DUE: [7, 1],
  DOC_EXPIRY: [30, 7],
};
/** Used when the customer has not chosen channels. The in-app inbox entry is always written in addition. */
export const DEFAULT_CHANNELS: ReminderChannel[] = ['SMS'];
/** Reminders go out at 09:00 IST on the notify day. */
export const SEND_HOUR_IST = 9;
const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD` of the IST calendar day containing the instant. */
export function istDate(d: Date): string {
  const t = new Date(d.getTime() + IST_MS);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** The calendar date stored in a `@db.Date` column (UTC midnight) as `YYYY-MM-DD`. */
export function dateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Instant of 09:00 IST on a `YYYY-MM-DD` day. */
export function sendInstant(day: string): Date {
  return new Date(`${day}T${pad(SEND_HOUR_IST)}:00:00+05:30`);
}

export function addDays(day: string, n: number): string {
  const t = new Date(`${day}T00:00:00Z`).getTime() + n * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}

export function daysBetween(fromDay: string, toDay: string): number {
  return Math.round(
    (new Date(`${toDay}T00:00:00Z`).getTime() - new Date(`${fromDay}T00:00:00Z`).getTime()) /
      DAY_MS,
  );
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** EMI days 29-31 clamp to the last day of shorter months. */
export function emiDateIn(year: number, month1: number, emiDay: number): string {
  return `${year}-${pad(month1)}-${pad(Math.min(emiDay, daysInMonth(year, month1)))}`;
}

/** EMI due dates on or after `fromDay` and on or before `toDay` (inclusive), never past the tenure end. */
export function emiOccurrences(
  emiDay: number,
  fromDay: string,
  toDay: string,
  tenureEnd?: string | null,
): string[] {
  const out: string[] = [];
  let y = Number(fromDay.slice(0, 4));
  let m = Number(fromDay.slice(5, 7));
  for (let i = 0; i < 14; i++) {
    const d = emiDateIn(y, m, emiDay);
    if (d > toDay) break;
    if (d >= fromDay && (!tenureEnd || d <= tenureEnd)) out.push(d);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export function whenLabel(leadDays: number): string {
  return leadDays <= 0 ? 'today' : leadDays === 1 ? 'tomorrow' : `in ${leadDays} days`;
}

export function dedupeKey(
  kind: ReminderKindName,
  subjectId: string,
  dueDay: string,
  leadDays: number,
  channel: ReminderChannel,
  offer = false,
): string {
  return `${kind}:${subjectId}:${dueDay}:${leadDays}:${channel}${offer ? ':OFFER' : ''}`;
}

/** Per-item mute is stored as a CANCELLED sentinel row with this key (one per subject). */
export const muteKey = (kind: ReminderKindName, subjectId: string): string =>
  `MUTE:${kind}:${subjectId}`;
export const isMuteKey = (k: string): boolean => k.startsWith('MUTE:');
export const isOfferKey = (k: string): boolean => k.endsWith(':OFFER');
/** Key without the channel (and offer) suffix: rows of one (subject, due, lead-time) share it. */
export function groupKey(k: string): string {
  return k.split(':').slice(0, 4).join(':');
}

export interface Planned {
  dueDay: string;
  leadDays: number;
  notifyAt: Date;
}

/**
 * Which (due date, lead time) pairs should have a reminder row now. A lead time whose send moment is already well in
 * the past is skipped: we never send a "30 days to renewal" message with 10 days left.
 */
export function plan(
  dueDays: string[],
  leadDays: number[],
  now: Date,
  horizonDays = 2,
  graceHours = 12,
): Planned[] {
  const out: Planned[] = [];
  const earliest = now.getTime() - graceHours * 3_600_000;
  const latest = now.getTime() + horizonDays * DAY_MS;
  for (const dueDay of dueDays)
    for (const lead of [...new Set(leadDays)].sort((a, b) => b - a)) {
      const notifyAt = sendInstant(addDays(dueDay, -lead));
      if (notifyAt.getTime() >= earliest && notifyAt.getTime() <= latest)
        out.push({ dueDay, leadDays: lead, notifyAt });
    }
  return out;
}

/** Only the largest lead time that is at least 15 days out may carry a (marketing) renewal offer. */
export function offerLeadDay(leadDays: number[]): number | null {
  const c = leadDays.filter((d) => d >= 15).sort((a, b) => b - a);
  return c[0] ?? null;
}

/** Strips anything that is not safe to place inside an SMS/e-mail template variable. */
export function safeVar(s: string, max = 40): string {
  let out = '';
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    out += c < 32 || c === 127 || '<>{}'.includes(ch) ? ' ' : ch;
  }
  return out.trim().slice(0, max) || '-';
}
