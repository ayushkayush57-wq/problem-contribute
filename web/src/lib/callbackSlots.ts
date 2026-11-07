/** Callback time slots, expressed in IST (the service hours are IST). Pure so it can be unit tested. */
export interface Slot { value: string; label: string; windowStart: string; windowEnd: string }

const IST_MIN = 330;
const RANGES: [number, number][] = [[9, 12], [12, 15], [15, 18], [18, 20]];
const pad = (n: number) => String(n).padStart(2, '0');

/** Calendar date in IST for an instant, as y/m/d plus weekday label. */
function istDate(d: Date) {
  const s = new Date(d.getTime() + IST_MIN * 60_000);
  return { y: s.getUTCFullYear(), m: s.getUTCMonth() + 1, d: s.getUTCDate(), dow: s.getUTCDay() };
}

export interface SlotHours { startHour: number; endHour: number; maxDaysAhead: number }
export const DEFAULT_HOURS: SlotHours = { startHour: 9, endHour: 20, maxDaysAhead: 7 };

export function buildSlots(now: Date = new Date(), days = 3, hours: SlotHours = DEFAULT_HOURS): Slot[] {
  const out: Slot[] = [];
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (let i = 0; i < Math.min(days, hours.maxDaysAhead); i++) {
    const day = istDate(new Date(now.getTime() + i * 86_400_000));
    for (const [a, b] of RANGES) {
      if (a < hours.startHour || b > hours.endHour) continue;
      const start = new Date(`${day.y}-${pad(day.m)}-${pad(day.d)}T${pad(a)}:00:00+05:30`);
      const end = new Date(`${day.y}-${pad(day.m)}-${pad(day.d)}T${pad(b)}:00:00+05:30`);
      if (start.getTime() < now.getTime() + 15 * 60_000) continue; // at least 15 minutes ahead
      const when = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : names[day.dow]!;
      out.push({ value: start.toISOString(), label: `${when} ${pad(day.d)}/${pad(day.m)}, ${a}:00 to ${b}:00 IST`, windowStart: start.toISOString(), windowEnd: end.toISOString() });
    }
  }
  return out;
}
