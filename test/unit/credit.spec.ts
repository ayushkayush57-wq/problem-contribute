import { bandFor } from '../../src/integrations/credit/credit.port';
import { simulateReport } from '../../src/integrations/credit/credit.simulator';
import {
  buildPlan,
  computeFactors,
  enquiryPenalty,
  FACTOR_WEIGHTS,
  simulateScore,
  SimInputError,
  utilisationPenalty,
} from '../../src/modules/credit/credit.model';
import { maskPan } from '../../src/common/utils/mask';
import {
  canMove,
  KYC_TRANSITIONS,
  MANDATE_TRANSITIONS,
  SIGN_TRANSITIONS,
  AA_TRANSITIONS,
} from '../../src/modules/application-journey/journey.state';
import { validateEnv } from '../../src/config/env';

const AS_OF = new Date('2026-11-01T00:00:00Z');
const id = { name: 'Asha Kumar', dob: '1990-04-12', pan: 'ABCDE1234F', mobile: '9876543210' };

describe('credit simulator', () => {
  it('is deterministic for the same input and as-of date, and flagged simulated', () => {
    const a = simulateReport(id, 0, AS_OF, 'CIBIL');
    const b = simulateReport(id, 0, AS_OF, 'CIBIL');
    expect(b).toEqual(a);
    expect(a.simulated).toBe(true);
    expect(a.score).toBeGreaterThanOrEqual(300);
    expect(a.score).toBeLessThanOrEqual(900);
  });

  it('different identities give different reports; PAN case does not matter', () => {
    const a = simulateReport(id, 0, AS_OF, 'CIBIL');
    expect(simulateReport({ ...id, pan: 'abcde1234f' }, 0, AS_OF, 'CIBIL')).toEqual(a);
    const scores = new Set(
      ['AAAAA1111A', 'BBBBB2222B', 'CCCCC3333C', 'DDDDD4444D', 'EEEEE5555E', 'FFFFF6666F'].map(
        (pan) => simulateReport({ ...id, pan }, 0, AS_OF, 'CIBIL').score,
      ),
    );
    expect(scores.size).toBeGreaterThan(2);
  });

  it('a refresh drifts deterministically and always adds one new enquiry', () => {
    const r0 = simulateReport(id, 0, AS_OF, 'CIBIL');
    const r1 = simulateReport(id, 1, AS_OF, 'CIBIL');
    expect(simulateReport(id, 1, AS_OF, 'CIBIL')).toEqual(r1);
    expect(r1.enquiries.length).toBe(r0.enquiries.length + 1);
  });

  it('produces internally consistent figures', () => {
    for (const pan of ['AAAAA1111A', 'BBBBB2222B', 'CCCCC3333C']) {
      const r = simulateReport({ ...id, pan }, 0, AS_OF, 'CIBIL');
      const rev = r.accounts.filter((a) => a.status === 'ACTIVE' && a.limitMinor);
      const limit = rev.reduce((s, a) => s + (a.limitMinor ?? 0), 0);
      const bal = rev.reduce((s, a) => s + a.balanceMinor, 0);
      expect(r.utilisation.revolvingLimitMinor).toBe(limit);
      expect(r.utilisation.revolvingBalanceMinor).toBe(bal);
      expect(r.paymentHistory.months).toHaveLength(24);
      expect(JSON.stringify(r)).not.toContain(pan); // the PAN never appears in a report
    }
  });
});

describe('score bands', () => {
  it('maps edges', () => {
    expect([300, 549, 550, 649, 650, 749, 750, 799, 800, 900].map(bandFor)).toEqual([
      'POOR',
      'POOR',
      'FAIR',
      'FAIR',
      'GOOD',
      'GOOD',
      'VERY_GOOD',
      'VERY_GOOD',
      'EXCELLENT',
      'EXCELLENT',
    ]);
  });
  it('factor weights sum to 100', () => {
    expect(FACTOR_WEIGHTS.reduce((s, f) => s + f.weightPct, 0)).toBe(100);
  });
});

/** A weak profile with a card at high utilisation and one overdue loan. */
function weakReport() {
  for (let i = 0; i < 200; i++) {
    const r = simulateReport(
      { ...id, pan: `ZZZZ${String(1000 + i)}Q`.slice(0, 5).padEnd(5, 'Z') + `${1000 + i}Q` },
      0,
      AS_OF,
      'CIBIL',
    );
    if (r.utilisation.pct >= 50 && r.dues.accountsWithDues > 0) return r;
  }
  throw new Error('no weak profile found');
}

describe('what-if rule model', () => {
  it('utilisation penalty is monotonic non-decreasing', () => {
    let prev = -1;
    for (let u = 0; u <= 100; u += 5) {
      const p = utilisationPenalty(u);
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
    expect(utilisationPenalty(5)).toBe(0);
    expect(utilisationPenalty(30)).toBe(25);
  });

  it('enquiry penalty grows then caps', () => {
    expect(enquiryPenalty(0)).toBe(0);
    expect(enquiryPenalty(1)).toBe(6);
    expect(enquiryPenalty(3)).toBe(14);
    expect(enquiryPenalty(10)).toBe(25);
  });

  it('paying down utilisation never lowers the estimate; clearing dues never lowers it; new enquiries never raise it', () => {
    const r = weakReport();
    const pay = simulateScore(r, [{ type: 'PAY_DOWN_UTILISATION', targetPct: 20 }]);
    expect(pay.delta).toBeGreaterThan(0);
    expect(pay.label).toBe('ESTIMATE');
    expect(simulateScore(r, [{ type: 'CLEAR_DUES' }]).delta).toBeGreaterThan(0);
    expect(simulateScore(r, [{ type: 'NEW_ENQUIRY', count: 2 }]).delta).toBeLessThan(0);
    // a "pay down" to a higher target than today is a no-op, not a score drop
    expect(simulateScore(r, [{ type: 'PAY_DOWN_UTILISATION', targetPct: 100 }]).delta).toBe(0);
  });

  it('clamps to 300..900, reports band changes and explains each step', () => {
    const r = weakReport();
    const all = simulateScore(r, [
      { type: 'PAY_DOWN_UTILISATION', targetPct: 5 },
      { type: 'CLEAR_DUES' },
    ]);
    expect(all.estimatedScore).toBeLessThanOrEqual(900);
    expect(all.estimatedScore).toBeGreaterThanOrEqual(r.score);
    expect(all.steps).toHaveLength(2);
    expect(all.steps.every((s) => s.explanation.length > 10)).toBe(true);
    expect(all.currentBand).toBe(bandFor(r.score));
    expect(all.bandChanged).toBe(all.currentBand !== all.estimatedBand);
    const worst = simulateScore({ ...r, score: 310 }, [{ type: 'NEW_ENQUIRY', count: 10 }]);
    expect(worst.estimatedScore).toBeGreaterThanOrEqual(300);
  });

  it('closing an account needs a real active account', () => {
    const r = weakReport();
    expect(() => simulateScore(r, [{ type: 'CLOSE_ACCOUNT', accountId: 'nope' }])).toThrow(
      SimInputError,
    );
    const active = r.accounts.find((a) => a.status === 'ACTIVE')!;
    const res = simulateScore(r, [{ type: 'CLOSE_ACCOUNT', accountId: active.id }]);
    expect(res.steps[0]!.rule).toBe('close-account');
  });

  it('improvement plan is ordered by expected impact and starts with dues for a weak profile', () => {
    const r = weakReport();
    const plan = buildPlan(r, AS_OF);
    expect(plan.length).toBeGreaterThan(1);
    expect(plan.map((p) => p.priority)).toEqual(plan.map((_, i) => i + 1));
    const impacts = plan.map((p) => p.expectedImpact.maxPoints);
    expect([...impacts].sort((a, b) => b - a)).toEqual(impacts);
    expect(plan.some((p) => p.id === 'clear-dues')).toBe(true);
    expect(computeFactors(r, AS_OF)).toHaveLength(5);
  });
});

describe('masking', () => {
  it('masks PAN without leaking the middle', () => {
    const m = maskPan('ABCDE1234F');
    expect(m).toBe('ABCxxxx34F');
    expect(m).not.toContain('DE12');
  });
});

describe('journey state machines', () => {
  it('terminal states never move and nothing goes backwards', () => {
    expect(canMove(KYC_TRANSITIONS, 'VERIFIED', 'IN_PROGRESS')).toBe(false);
    expect(canMove(KYC_TRANSITIONS, 'FAILED', 'VERIFIED')).toBe(false);
    expect(canMove(KYC_TRANSITIONS, 'IN_PROGRESS', 'VERIFIED')).toBe(true);
    expect(canMove(SIGN_TRANSITIONS, 'SIGNED', 'DECLINED')).toBe(false);
    expect(canMove(SIGN_TRANSITIONS, 'SENT', 'SIGNED')).toBe(true);
    expect(canMove(MANDATE_TRANSITIONS, 'ACTIVE', 'PENDING')).toBe(false);
    expect(canMove(MANDATE_TRANSITIONS, 'ACTIVE', 'CANCELLED')).toBe(true);
    expect(canMove(AA_TRANSITIONS, 'REVOKED', 'ACTIVE')).toBe(false);
  });
});

describe('vendor env guard rails', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_SECRET: 'x'.repeat(40),
    ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  };
  it('defaults to simulators outside production', () => {
    const e = validateEnv(base);
    expect(e.CREDIT_BUREAU_PROVIDER).toBe('simulator');
    expect(e.KYC_PROVIDER).toBe('simulator');
  });
  it('http_generic needs https base url and a key', () => {
    expect(() => validateEnv({ ...base, CREDIT_BUREAU_PROVIDER: 'http_generic' })).toThrow(
      /CREDIT_BUREAU_BASE_URL/,
    );
    expect(() =>
      validateEnv({
        ...base,
        KYC_PROVIDER: 'http_generic',
        KYC_BASE_URL: 'http://x.test',
        KYC_API_KEY: 'k'.repeat(20),
      }),
    ).toThrow(/must be https/);
    expect(
      validateEnv({
        ...base,
        KYC_PROVIDER: 'http_generic',
        KYC_BASE_URL: 'https://x.test',
        KYC_API_KEY: 'k'.repeat(20),
      }).KYC_PROVIDER,
    ).toBe('http_generic');
  });
  it('refuses every simulator in production', () => {
    const prod = {
      ...base,
      JWT_SECRET: Buffer.from('prod-grade-random-material-0123456789abcdef!!').toString('base64'),
      ENCRYPTION_KEY: Buffer.from('0123456789abcdef0123456789abcdeF').toString('base64'),
      NODE_ENV: 'production',
      PUBLIC_BASE_URL: 'https://www.example.in',
      CORS_ORIGINS: 'https://www.example.in',
      TRUST_PROXY: '1',
      SMS_PROVIDER: 'msg91',
      MSG91_AUTH_KEY: 'k'.repeat(20),
      MSG91_OTP_TEMPLATE_ID: 'template_1234',
    };
    expect(() => validateEnv(prod)).toThrow(
      /CREDIT_BUREAU_PROVIDER=simulator is not allowed in production/,
    );
    expect(() => validateEnv(prod)).toThrow(/KYC_WEBHOOK_SECRET/);
  });
});
