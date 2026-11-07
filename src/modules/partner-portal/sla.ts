export type SlaState = 'NONE' | 'OPEN' | 'DUE_SOON' | 'BREACHED' | 'MET' | 'MET_LATE';

export interface SlaTimer {
  dueAt: string | null;
  state: SlaState;
  /** Hours elapsed until the milestone (or until now when still open). */
  elapsedHours: number | null;
}

const HOUR = 3_600_000;
const round = (n: number) => Math.round(n * 10) / 10;

/**
 * One SLA timer. `doneAt` is when the partner met the milestone (null = still open).
 * `closed` means the lead left the partner phase without the milestone (lost, invalid ...): no timer applies.
 */
export function slaTimer(
  start: Date | null,
  hours: number | null | undefined,
  doneAt: Date | null,
  now: Date,
  closed = false,
): SlaTimer {
  if (!start || !hours || hours <= 0) return { dueAt: null, state: 'NONE', elapsedHours: null };
  const due = new Date(start.getTime() + hours * HOUR);
  if (doneAt)
    return {
      dueAt: due.toISOString(),
      state: doneAt <= due ? 'MET' : 'MET_LATE',
      elapsedHours: round((doneAt.getTime() - start.getTime()) / HOUR),
    };
  if (closed) return { dueAt: due.toISOString(), state: 'NONE', elapsedHours: null };
  const left = due.getTime() - now.getTime();
  return {
    dueAt: due.toISOString(),
    state: left < 0 ? 'BREACHED' : left < Math.min(HOUR, (hours * HOUR) / 4) ? 'DUE_SOON' : 'OPEN',
    elapsedHours: round((now.getTime() - start.getTime()) / HOUR),
  };
}

/** "Ravi Kumar" -> "R*** K***". Never reveals more than initials in the inbox. */
export const maskName = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `${w.slice(0, 1)}***`)
    .join(' ');
