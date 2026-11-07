import { maskName, slaTimer } from '../../src/modules/partner-portal/sla';
import { canonical } from '../../src/modules/postbacks/postbacks.service';
import { sanitizeProps } from '../../src/modules/product-analytics/taxonomy';

const H = 3_600_000;
const t0 = new Date('2026-01-01T00:00:00Z');
const at = (h: number) => new Date(t0.getTime() + h * H);

describe('partner SLA timers', () => {
  it('has no timer without a policy', () => {
    expect(slaTimer(t0, null, null, at(100)).state).toBe('NONE');
    expect(slaTimer(null, 4, null, at(100)).state).toBe('NONE');
  });
  it('is open, due soon, then breached while no response has been given', () => {
    expect(slaTimer(t0, 8, null, at(1)).state).toBe('OPEN');
    expect(slaTimer(t0, 8, null, at(7.5)).state).toBe('DUE_SOON');
    expect(slaTimer(t0, 8, null, at(8.01)).state).toBe('BREACHED');
  });
  it('records met and met-late once the milestone is reached', () => {
    expect(slaTimer(t0, 8, at(3), at(50)).state).toBe('MET');
    expect(slaTimer(t0, 8, at(9), at(50)).state).toBe('MET_LATE');
    expect(slaTimer(t0, 8, at(9), at(50)).elapsedHours).toBe(9);
  });
  it('does not run for leads that left the partner phase', () => {
    expect(slaTimer(t0, 8, null, at(100), true).state).toBe('NONE');
  });
});

describe('helpers', () => {
  it('masks names to initials', () => expect(maskName('Ravi Kumar')).toBe('R*** K***'));
  it('signs postbacks over a canonical, order-independent string', () => {
    expect(canonical({ b: '2', a: '1' })).toBe('a=1&b=2');
  });
  it('drops PII-looking analytics props', () => {
    const r = sanitizeProps({
      category: 'loan',
      phone: '9876543210',
      note: 'call 9876543210',
      who: 'a@b.co',
      n: 3,
      ok: true,
      nested: { a: 1 },
    });
    expect(r.props).toEqual({ category: 'loan', n: 3, ok: true });
    expect(r.dropped).toBe(4);
  });
});
