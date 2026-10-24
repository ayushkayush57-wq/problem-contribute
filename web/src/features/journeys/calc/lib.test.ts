import { describe, expect, it } from 'vitest';
import { boundsError, bpsToPercent, clamp, fromPaise, parseNumeric, percentToBps, toPaise, MAX_PRINCIPAL_MINOR } from './lib';

describe('rupee <-> paise', () => {
  it('converts to integer paise', () => {
    expect(toPaise(500000)).toBe(50_000_000);
    expect(toPaise('1234.56')).toBe(123_456);
    expect(toPaise(1.005)).toBe(101);
    expect(toPaise(0.1 + 0.2)).toBe(30);
    expect(Number.isInteger(toPaise(19.99))).toBe(true);
  });
  it('rejects invalid', () => {
    expect(toPaise('')).toBeNull();
    expect(toPaise('abc')).toBeNull();
    expect(toPaise(-1)).toBeNull();
    expect(toPaise(Number.NaN)).toBeNull();
  });
  it('round-trips', () => { expect(fromPaise(toPaise(250000.5)!)).toBe(250000.5); });
  it('max principal is representable', () => { expect(toPaise(10_000_000_000)).toBe(MAX_PRINCIPAL_MINOR); });
  it('percent <-> bps', () => { expect(percentToBps(10.5)).toBe(1050); expect(percentToBps(8.35)).toBe(835); expect(bpsToPercent(1050)).toBe(10.5); expect(percentToBps(-1)).toBeNull(); });
});
describe('bounds', () => {
  it('flags out of range', () => {
    expect(boundsError(0, 1, 10)).toMatch(/Minimum/);
    expect(boundsError(11, 1, 10)).toMatch(/Maximum/);
    expect(boundsError(5, 1, 10)).toBeNull();
    expect(boundsError(null, 1, 10)).toBe('Enter a number');
  });
  it('clamps', () => { expect(clamp(5, 1, 3)).toBe(3); expect(clamp(-5, 1, 3)).toBe(1); });
  it('parses typed input', () => { expect(parseNumeric('5,00,000')).toBe(500000); expect(parseNumeric('')).toBeNull(); expect(parseNumeric('x')).toBeNull(); });
});
