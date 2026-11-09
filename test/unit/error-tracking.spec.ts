import {
  NoopErrorTracker,
  SentryErrorTracker,
  parseDsn,
  scrubError,
  scrubString,
} from '../../src/infrastructure/observability/error-tracking';
import { createErrorTracker } from '../../src/infrastructure/observability/observability.module';

const DSN = 'https://abc123@o1.ingest.example.io/42';

describe('error tracking port', () => {
  it('is off by default: no DSN means a no-op tracker', () => {
    const t = createErrorTracker({
      SENTRY_DSN: undefined,
      SENTRY_ENVIRONMENT: undefined,
      NODE_ENV: 'test',
    });
    expect(t).toBeInstanceOf(NoopErrorTracker);
    expect(t.enabled).toBe(false);
    expect(() => t.capture(new Error('x'))).not.toThrow();
  });

  it('builds a Sentry-compatible envelope endpoint from the DSN', () => {
    expect(parseDsn(DSN)).toEqual({
      endpoint: 'https://o1.ingest.example.io/api/42/envelope/',
      publicKey: 'abc123',
    });
    expect(parseDsn('https://k@host.example/sentry/7').endpoint).toBe(
      'https://host.example/sentry/api/7/envelope/',
    );
    expect(() => parseDsn('https://host.example/1')).toThrow();
  });

  it('scrubs personal data from messages and stacks', () => {
    const msg =
      'failed for ravi.kumar@example.com phone 9876543210 +91 98765 43210 PAN ABCDE1234F aadhaar 1234 5678 9012 ' +
      'Bearer abcdefghijklmnop1234 jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk otp=123456 token: s3cr3tvalue acct 123456789012345';
    const s = scrubString(msg);
    for (const leak of [
      'ravi.kumar',
      '9876543210',
      '98765 43210',
      'ABCDE1234F',
      '5678 9012',
      'abcdefghijklmnop1234',
      'eyJhbGci',
      '123456',
      's3cr3tvalue',
      '123456789012345',
    ])
      expect(s).not.toContain(leak);
    const e = new Error('lookup for 9876543210 failed');
    e.stack = `Error: lookup for 9876543210 failed\n    at fn (/app/dist/x.js:1:1)`;
    const out = scrubError(e);
    expect(out.value).not.toContain('9876543210');
    expect(out.stack).not.toContain('9876543210');
    expect(scrubError('boom ABCDE1234F').value).toBe('boom [pan]');
  });

  it('sends only scrubbed exception text and route-pattern tags: no user, request, headers, body, extra', async () => {
    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    const t = new SentryErrorTracker(DSN, 'staging', '1.2.3', (url, init) => {
      calls.push({ url, headers: init.headers, body: init.body });
      return Promise.resolve({ ok: true, status: 200 });
    });
    t.capture(new Error('db failed for user 9876543210 a@b.co'), {
      requestId: 'req-1',
      route: '/api/v1/leads/:id',
      method: 'GET',
      status: 500,
    });
    await t.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://o1.ingest.example.io/api/42/envelope/');
    expect(calls[0]!.headers['X-Sentry-Auth']).toContain('sentry_key=abc123');
    const lines = calls[0]!.body.split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[1]).toEqual({ type: 'event' });
    const ev = lines[2]!;
    expect(ev.environment).toBe('staging');
    expect(ev.release).toBe('1.2.3');
    expect(ev.tags).toEqual({
      request_id: 'req-1',
      route: '/api/v1/leads/:id',
      method: 'GET',
      status: '500',
    });
    for (const banned of ['user', 'request', 'extra', 'breadcrumbs', 'contexts'])
      expect(ev).not.toHaveProperty(banned);
    expect(calls[0]!.body).not.toMatch(/9876543210|a@b\.co/);
  });

  it('rate-limits an error storm and never throws when the tracker is down', async () => {
    let n = 0;
    const t = new SentryErrorTracker(
      DSN,
      'x',
      undefined,
      () => {
        n++;
        return Promise.reject(new Error('network down'));
      },
      5,
    );
    for (let i = 0; i < 20; i++) t.capture(new Error('e'));
    await t.flush();
    expect(n).toBe(5);
    expect(t.dropped).toBe(15);
  });
});
