import { describe, expect, it } from 'vitest';
import { buildSlots } from './callbackSlots';

describe('buildSlots (IST service hours)', () => {
  it('offers only slots inside 09:00-20:00 IST and at least 15 minutes ahead', () => {
    // 2026-03-02 10:00 IST = 04:30 UTC
    const now = new Date('2026-03-02T04:30:00Z');
    const slots = buildSlots(now, 2);
    expect(slots.length).toBeGreaterThan(0);
    for (const s of slots) {
      expect(new Date(s.windowStart).getTime()).toBeGreaterThanOrEqual(now.getTime() + 15 * 60_000);
      const startIst = new Date(new Date(s.windowStart).getTime() + 330 * 60_000).getUTCHours();
      const endIst = new Date(new Date(s.windowEnd).getTime() + 330 * 60_000).getUTCHours();
      expect(startIst).toBeGreaterThanOrEqual(9);
      expect(endIst === 0 ? 24 : endIst).toBeLessThanOrEqual(20);
    }
    // the 09-12 and 12-15 ranges: 09-12 already started, 12-15 is still ahead today
    expect(slots[0]!.label).toBe('Today 02/03, 12:00 to 15:00 IST');
    expect(slots.some((s) => s.label.startsWith('Tomorrow'))).toBe(true);
  });

  it('respects configured hours and horizon', () => {
    const now = new Date('2026-03-02T00:00:00Z');
    expect(buildSlots(now, 5, { startHour: 9, endHour: 20, maxDaysAhead: 1 }).every((s) => s.label.startsWith('Today'))).toBe(true);
    expect(buildSlots(now, 1, { startHour: 12, endHour: 15, maxDaysAhead: 7 })).toHaveLength(1);
  });
});
