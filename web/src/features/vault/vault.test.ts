import { describe, expect, it } from 'vitest';
import { tokenFromHash } from './CoApplicantRespond';
import { confidenceLabel, fieldLabel, fmtSize, fromEditValue, isMoneyField, toEditValue } from './parts';
import { kindLabel } from './api';

describe('vault helpers', () => {
  it('reads the invite token only from the URL fragment', () => {
    expect(tokenFromHash('#t=abc_DEF-123')).toBe('abc_DEF-123');
    expect(tokenFromHash('')).toBe('');
    expect(tokenFromHash('#other=1')).toBe('');
  });

  it('converts money fields between paise and rupees without float drift', () => {
    expect(isMoneyField('netMonthlyMinor')).toBe(true);
    expect(isMoneyField('pincode')).toBe(false);
    expect(toEditValue('netMonthlyMinor', '5000000')).toBe('50000');
    expect(toEditValue('pincode', '411001')).toBe('411001');
    expect(fromEditValue('netMonthlyMinor', '61000')).toBe('6100000');
    expect(fromEditValue('netMonthlyMinor', '61000.5')).toBe('6100050');
    expect(fromEditValue('fullName', '  Asha Kumar ')).toBe('Asha Kumar');
  });

  it('formats sizes, confidence and labels', () => {
    expect(fmtSize(500)).toBe('1 KB');
    expect(fmtSize(2 * 1024 * 1024)).toBe('2.0 MB');
    expect(confidenceLabel(8750)).toBe('88%');
    expect(fieldLabel('netMonthlyMinor')).toBe('Net monthly pay');
    expect(fieldLabel('someNewField')).toBe('Somenewfield');
    expect(kindLabel('SALARY_SLIP')).toBe('Salary slip');
    expect(kindLabel('UNKNOWN_KIND')).toBe('unknown kind');
  });
});
