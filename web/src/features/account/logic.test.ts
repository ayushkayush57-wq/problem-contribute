import { describe, expect, it } from 'vitest';
import { canCancel, isClosed, leadStatusInfo, stepIndex, validateUpload } from './logic';

describe('validateUpload', () => {
  it('accepts pdf/jpeg/png up to 5MB', () => {
    expect(validateUpload({ name: 'a.pdf', size: 1000, type: 'application/pdf' })).toBeNull();
    expect(validateUpload({ name: 'a.JPG', size: 5 * 1024 * 1024, type: 'image/jpeg' })).toBeNull();
  });
  it('rejects big, empty and wrong types', () => {
    expect(validateUpload({ name: 'a.pdf', size: 5 * 1024 * 1024 + 1, type: 'application/pdf' })).toMatch(/5 MB/);
    expect(validateUpload({ name: 'a.pdf', size: 0, type: 'application/pdf' })).toMatch(/empty/);
    expect(validateUpload({ name: 'a.gif', size: 10, type: 'image/gif' })).toMatch(/Only PDF/);
    expect(validateUpload({ name: 'a.exe', size: 10, type: '' })).toMatch(/Only PDF/);
  });
});
describe('application status helpers', () => {
  it('closed statuses disable uploads', () => { for (const s of ['REJECTED', 'CANCELLED', 'EXPIRED', 'COMPLETED', 'DISBURSED', 'POLICY_ISSUED']) expect(isClosed(s)).toBe(true); expect(isClosed('SUBMITTED')).toBe(false); });
  it('cancellable only before disbursal', () => { expect(canCancel('APPROVED')).toBe(true); expect(canCancel('DISBURSED')).toBe(false); expect(canCancel('REJECTED')).toBe(false); });
  it('stepper index', () => { expect(stepIndex('STARTED')).toBe(0); expect(stepIndex('POLICY_ISSUED')).toBe(stepIndex('DISBURSED')); expect(stepIndex('REJECTED')).toBe(-1); });
});
describe('lead labels', () => { it('maps and falls back', () => { expect(leadStatusInfo('WITH_PROVIDER').label).toBe('With provider'); expect(leadStatusInfo('X').label).toBe('X'); }); });
