import { describe, expect, it } from 'vitest';
import { safeReturn } from './SimulatedProvider';

describe('safeReturn', () => {
  const origin = 'http://localhost:3614';
  it('keeps same-origin /account paths', () => {
    expect(safeReturn('http://localhost:3614/account/applications/app_x?return=esign&rec=1', origin)).toBe('/account/applications/app_x?return=esign&rec=1');
  });
  it('refuses other origins, other paths and junk (no open redirect)', () => {
    expect(safeReturn('https://evil.example/account/x', origin)).toBeNull();
    expect(safeReturn('http://localhost:3614/admin', origin)).toBeNull();
    expect(safeReturn('//evil.example/account/x', origin)).toBeNull();
    expect(safeReturn('javascript:alert(1)', origin)).toBeNull();
    expect(safeReturn(null, origin)).toBeNull();
  });
});
