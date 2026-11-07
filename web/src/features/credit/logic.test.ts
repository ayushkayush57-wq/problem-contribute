import { describe, expect, it } from 'vitest';
import { arcPath, BAND_META, BAND_ORDER, gaugePoint, pullSchema, rupees, scoreFraction } from './logic';

describe('credit logic', () => {
  it('maps scores to gauge fractions and clamps', () => {
    expect(scoreFraction(300)).toBe(0);
    expect(scoreFraction(900)).toBe(1);
    expect(scoreFraction(600)).toBeCloseTo(0.5);
    expect(scoreFraction(100)).toBe(0);
    expect(scoreFraction(1200)).toBe(1);
  });
  it('places gauge ends on the horizontal diameter and the middle at the top', () => {
    const l = gaugePoint(0, 100, 100, 80);
    const r = gaugePoint(1, 100, 100, 80);
    const m = gaugePoint(0.5, 100, 100, 80);
    expect(l.x).toBeCloseTo(20);
    expect(r.x).toBeCloseTo(180);
    expect(l.y).toBeCloseTo(100);
    expect(m.y).toBeCloseTo(20);
    expect(arcPath(0, 1, 100, 100, 80)).toMatch(/^M 20\.00 100\.00 A 80 80 0 1 1 180\.00/);
    expect(arcPath(0, 0.25, 100, 100, 80)).toContain(' 0 0 1 ');
  });
  it('has copy for every band, in order', () => {
    expect(BAND_ORDER.every((b) => BAND_META[b].message.length > 20)).toBe(true);
  });
  it('formats paise as rupees with Indian grouping', () => {
    expect(rupees(12_345_600)).toBe('₹1,23,456');
  });
  it('validates the pull form (PAN shape, age)', () => {
    expect(pullSchema.safeParse({ pan: 'abcde1234f', dob: '1990-01-01', name: 'Asha Kumar' }).success).toBe(true);
    expect(pullSchema.parse({ pan: 'abcde1234f', dob: '1990-01-01', name: 'Asha Kumar' }).pan).toBe('ABCDE1234F');
    expect(pullSchema.safeParse({ pan: 'bad', dob: '1990-01-01', name: 'Asha Kumar' }).success).toBe(false);
    expect(pullSchema.safeParse({ pan: 'ABCDE1234F', dob: '2020-01-01', name: 'Asha Kumar' }).success).toBe(false);
    expect(pullSchema.safeParse({ pan: 'ABCDE1234F', dob: '1990-01-01', name: 'A' }).success).toBe(false);
    expect(pullSchema.safeParse({ pan: 'ABCDE1234F', dob: '1990-01-01' }).success).toBe(false);
  });
});
