import { describe, expect, it } from 'vitest';
import { looksSensitive, validPhone } from './api';

describe('chat input helpers', () => {
  it('accepts Indian mobile numbers only', () => {
    expect(validPhone('98765 43210')).toBe(true);
    expect(validPhone('+91-9876543210')).toBe(true);
    expect(validPhone('12345')).toBe(false);
    expect(validPhone('5876543210')).toBe(false);
  });
  it('warns on PAN, Aadhaar, OTP and card shaped text but not on plain questions', () => {
    expect(looksSensitive('my pan is ABCDE1234F')).toBe(true);
    expect(looksSensitive('aadhaar 2345 6789 0123')).toBe(true);
    expect(looksSensitive('otp 482913')).toBe(true);
    expect(looksSensitive('4111 1111 1111 1111')).toBe(true);
    expect(looksSensitive('EMI for 500000 at 10% for 36 months')).toBe(false);
  });
});
