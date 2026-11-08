import { describe, expect, it } from 'vitest';
import { isRupees, nextEmiDate, parseLeadDays, renewalLabel, rupeesToPaiseString } from './logic';

describe('parseLeadDays', () => {
  it('accepts comma/space separated whole numbers, de-duplicates and sorts descending', () => {
    expect(parseLeadDays('7, 30 15,7 1')).toEqual({ ok: true, days: [30, 15, 7, 1] });
    expect(parseLeadDays('0')).toEqual({ ok: true, days: [0] });
  });
  it('rejects empty, fractional, negative, too large and too many', () => {
    expect(parseLeadDays('')).toMatchObject({ ok: false });
    expect(parseLeadDays('3.5')).toMatchObject({ ok: false });
    expect(parseLeadDays('-1')).toMatchObject({ ok: false });
    expect(parseLeadDays('61')).toMatchObject({ ok: false });
    expect(parseLeadDays('1 2 3 4 5 6 7')).toMatchObject({ ok: false });
    expect(parseLeadDays('a')).toMatchObject({ ok: false });
  });
});

describe('rupees to paise', () => {
  it('converts without float drift and rejects junk', () => {
    expect(rupeesToPaiseString('12,500.50')).toBe('1250050');
    expect(rupeesToPaiseString('0.07')).toBe('7');
    expect(rupeesToPaiseString('')).toBeUndefined();
    expect(rupeesToPaiseString('12.345')).toBeUndefined();
    expect(rupeesToPaiseString('-5')).toBeUndefined();
  });
  it('isRupees allows blank', () => {
    expect(isRupees('')).toBe(true);
    expect(isRupees(undefined)).toBe(true);
    expect(isRupees('abc')).toBe(false);
  });
});

describe('renewalLabel', () => {
  it('words the distance and picks a tone', () => {
    expect(renewalLabel(-3)).toEqual({ text: 'Ended 3 days ago', tone: 'danger' });
    expect(renewalLabel(0).text).toBe('Ends today');
    expect(renewalLabel(1).text).toBe('Ends in 1 day');
    expect(renewalLabel(20).tone).toBe('warning');
    expect(renewalLabel(200).tone).toBe('success');
  });
});

describe('nextEmiDate', () => {
  it('returns this month when the day is still ahead, else next month', () => {
    expect(nextEmiDate(20, new Date(2026, 10, 8))).toBe('2026-11-20');
    expect(nextEmiDate(5, new Date(2026, 10, 8))).toBe('2026-12-05');
    expect(nextEmiDate(5, new Date(2026, 11, 20))).toBe('2027-01-05');
  });
  it('clamps day 31 to month end and respects the last EMI date', () => {
    expect(nextEmiDate(31, new Date(2027, 1, 1))).toBe('2027-02-28');
    expect(nextEmiDate(5, new Date(2026, 10, 8), '2026-11-30')).toBeNull();
  });
});
