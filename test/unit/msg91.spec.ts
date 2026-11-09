import { BadGatewayException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { buildSmsProviders } from '../../src/integrations/integrations.module';
import { Msg91Options, Msg91Sms, maskPhone } from '../../src/integrations/sms/msg91.sms';
import { SimulatorSms } from '../../src/integrations/simulators';
import { validateEnv } from '../../src/config/env';

const KEY = 'sk_live_msg91_SUPER_SECRET_KEY_0123456789';
const TEMPLATE = 'tmpl0123456789abcdef01';
const PHONE = '9876543210';
const CODE = '482913';

type Call = { url: string; init: RequestInit };
function mock(responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const r = responses[Math.min(calls.length - 1, responses.length - 1)]!;
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}
const json = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const netErr = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });

function adapter(responses: (Response | Error)[], over: Partial<Msg91Options> = {}) {
  const m = mock(responses);
  const sms = new Msg91Sms({
    authKey: KEY,
    otpTemplateId: TEMPLATE,
    otpVariable: 'otp',
    genericVariable: 'message',
    baseUrl: 'https://control.msg91.com',
    timeoutMs: 2000,
    fetchImpl: m.fetchImpl,
    ...over,
  });
  return { sms, ...m };
}

/** Everything the adapter and Nest's Logger wrote, so we can prove what never appears. */
function captureLogs() {
  const lines: string[] = [];
  const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((lvl) =>
    jest.spyOn(Logger.prototype, lvl).mockImplementation((...a: unknown[]) => {
      lines.push(a.map(String).join(' '));
    }),
  );
  return { lines, restore: () => spies.forEach((s) => s.mockRestore()) };
}

describe('Msg91Sms', () => {
  let logs: ReturnType<typeof captureLogs>;
  beforeEach(() => {
    logs = captureLogs();
  });
  afterEach(() => logs.restore());

  it('sends the documented Flow API request: POST, header auth, JSON body with DLT template and country-coded number', async () => {
    const { sms, calls } = adapter([json({ type: 'success', message: 'req_abc123' })]);
    const r = await sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k1' });
    expect(r).toEqual({ providerRef: 'req_abc123' });
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe('https://control.msg91.com/api/v5/flow/');
    expect(init.method).toBe('POST');
    const h = init.headers as Record<string, string>;
    expect(h.authkey).toBe(KEY);
    expect(h['content-type']).toBe('application/json');
    expect(h.accept).toBe('application/json');
    expect(JSON.parse(init.body as string)).toEqual({
      template_id: TEMPLATE,
      short_url: '0',
      recipients: [{ mobiles: `91${PHONE}`, otp: CODE }],
    });
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('keeps the secret out of the URL, the body, logs and serialisation', async () => {
    const { sms, calls } = adapter([json({ type: 'success', message: 'ok_ref' })]);
    await sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k' });
    expect(calls[0]!.url).not.toContain(KEY);
    expect(calls[0]!.init.body as string).not.toContain(KEY);
    expect(JSON.stringify(sms)).not.toContain(KEY);
    expect(String(Object.values(sms))).not.toContain(KEY);
    expect(logs.lines.join('\n')).not.toContain(KEY);
  });

  it('never logs the code or the full number, only a masked number and the provider reference', async () => {
    const ok = adapter([json({ type: 'success', message: 'ref_1' })]);
    await ok.sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k' });
    const bad = adapter([
      json({ type: 'error', message: `bad number 91${PHONE} code ${CODE}` }, 400),
    ]);
    await expect(bad.sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k2' })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    const net = adapter([new Error('boom')]);
    await expect(net.sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k3' })).rejects.toBeDefined();
    const all = logs.lines.join('\n');
    expect(all.length).toBeGreaterThan(0);
    expect(all).not.toContain(CODE);
    expect(all).not.toContain(PHONE);
    expect(all).not.toContain(`91${PHONE}`);
    expect(all).toContain(maskPhone(PHONE));
    expect(maskPhone(PHONE)).toBe('******3210');
  });

  it('maps provider rejections to a generic 502 with no provider detail', async () => {
    for (const res of [
      json({ type: 'error', message: 'Template not approved: SECRET-DETAIL', code: '311' }, 200),
      json({ type: 'error', message: 'Authentication failure', code: '401' }, 401),
      json('<html>gateway oops</html>', 502),
      json('not json at all', 200),
    ]) {
      const { sms } = adapter([res]);
      const e = await sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k' }).catch((x) => x);
      expect(e).toBeInstanceOf(BadGatewayException);
      expect(e.getStatus()).toBe(502);
      expect(JSON.stringify(e.getResponse())).not.toMatch(
        /SECRET|Template not|Authentication failure|oops|311/i,
      );
    }
  });

  it('maps timeouts and network errors to a generic 503 and does not retry ambiguous failures', async () => {
    const timeout = Object.assign(new Error('The operation was aborted'), { name: 'TimeoutError' });
    for (const err of [timeout, netErr('ECONNRESET'), netErr('ETIMEDOUT'), new Error('whatever')]) {
      const { sms, calls } = adapter([err]);
      const e = await sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k' }).catch((x) => x);
      expect(e).toBeInstanceOf(ServiceUnavailableException);
      expect(e.getStatus()).toBe(503);
      expect(JSON.stringify(e.getResponse())).not.toMatch(
        /ECONN|ETIMEDOUT|aborted|whatever|fetch/i,
      );
      expect(calls).toHaveLength(1); // the request may have been delivered: sending again could double-send
    }
  });

  it('retries exactly once, and only when the request provably never left (DNS / refused connection)', async () => {
    const a = adapter([netErr('ENOTFOUND'), json({ type: 'success', message: 'ref_2' })]);
    await expect(a.sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k' })).resolves.toEqual({
      providerRef: 'ref_2',
    });
    expect(a.calls).toHaveLength(2);
    const b = adapter([
      netErr('ECONNREFUSED'),
      netErr('ECONNREFUSED'),
      json({ type: 'success', message: 'x' }),
    ]);
    await expect(b.sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(b.calls).toHaveLength(2);
    // an HTTP-level error is never retried
    const c = adapter([json({ type: 'error' }, 500), json({ type: 'success', message: 'x' })]);
    await expect(c.sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k' })).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(c.calls).toHaveLength(1);
  });

  it('enforces a hard timeout on the request', async () => {
    const never = (async (_u: string, init: RequestInit) =>
      new Promise((_res, rej) => {
        (init.signal as AbortSignal).addEventListener('abort', () =>
          rej(Object.assign(new Error('aborted'), { name: 'TimeoutError' })),
        );
      })) as unknown as typeof fetch;
    const sms = new Msg91Sms({
      authKey: KEY,
      otpTemplateId: TEMPLATE,
      otpVariable: 'otp',
      genericVariable: 'message',
      baseUrl: 'https://control.msg91.com',
      timeoutMs: 50,
      fetchImpl: never,
    });
    const t0 = Date.now();
    await expect(sms.sendOtp(PHONE, CODE, { idempotencyKey: 'k' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('free-text SMS fails closed without a DLT generic template, and uses it when configured', async () => {
    const a = adapter([json({ type: 'success', message: 'r' })]);
    await expect(a.sms.send(PHONE, 'hello', { idempotencyKey: 'k' })).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(a.calls).toHaveLength(0);
    const b = adapter([json({ type: 'success', message: 'r' })], {
      genericTemplateId: 'gen0123456',
    });
    await b.sms.send(PHONE, 'hello', { idempotencyKey: 'k' });
    expect(JSON.parse(b.calls[0]!.init.body as string)).toMatchObject({
      template_id: 'gen0123456',
      recipients: [{ mobiles: `91${PHONE}`, message: 'hello' }],
    });
  });

  it('refuses to be built without a key and is never flagged as a simulator', () => {
    expect(() => adapter([], { authKey: '' })).toThrow();
    const { sms } = adapter([]);
    expect(sms.isSimulator).toBe(false);
    expect(sms.provider).toBe('msg91');
  });
});

describe('SMS provider selection and env validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_SECRET: 'x'.repeat(40),
    ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  };
  const msg91 = {
    ...base,
    SMS_PROVIDER: 'msg91',
    MSG91_AUTH_KEY: KEY,
    MSG91_OTP_TEMPLATE_ID: TEMPLATE,
  };
  const prodMsg91 = {
    ...msg91,
    JWT_SECRET: Buffer.from('prod-grade-random-material-0123456789abcdef!!').toString('base64'),
    ENCRYPTION_KEY: Buffer.from('0123456789abcdef0123456789abcdeF').toString('base64'),
    NODE_ENV: 'production',
    // regulated-vendor adapters: simulators are refused in production
    CREDIT_BUREAU_PROVIDER: 'http_generic',
    CREDIT_BUREAU_BASE_URL: 'https://bureau.example.in',
    CREDIT_BUREAU_API_KEY: 'k'.repeat(20),
    KYC_PROVIDER: 'http_generic',
    KYC_BASE_URL: 'https://kyc.example.in',
    KYC_API_KEY: 'k'.repeat(20),
    AA_PROVIDER: 'http_generic',
    AA_BASE_URL: 'https://aa.example.in',
    AA_API_KEY: 'k'.repeat(20),
    ESIGN_PROVIDER: 'http_generic',
    ESIGN_BASE_URL: 'https://esign.example.in',
    ESIGN_API_KEY: 'k'.repeat(20),
    MANDATE_PROVIDER: 'http_generic',
    MANDATE_BASE_URL: 'https://mandate.example.in',
    MANDATE_API_KEY: 'k'.repeat(20),
    OCR_PROVIDER: 'http_generic',
    OCR_BASE_URL: 'https://ocr.example.in',
    OCR_API_KEY: 'k'.repeat(20),
    KYC_WEBHOOK_SECRET: 'w'.repeat(32),
    LLM_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'k'.repeat(32),
    PUBLIC_BASE_URL: 'https://www.example.in',
    CORS_ORIGINS: 'https://www.example.in',
    TRUST_PROXY: '1',
  };

  it('simulator is the dev default and is refused in production', () => {
    expect(validateEnv(base).SMS_PROVIDER).toBe('simulator');
    expect(() => validateEnv({ ...prodMsg91, SMS_PROVIDER: 'simulator' })).toThrow(
      /SMS_PROVIDER=simulator/,
    );
    expect(() => validateEnv({ ...prodMsg91, SMS_PROVIDER: undefined })).toThrow(
      /SMS_PROVIDER=simulator/,
    );
    expect(() => validateEnv(prodMsg91)).not.toThrow();
  });

  it('msg91 requires its key and template, https, and sane values', () => {
    expect(validateEnv(msg91).SMS_PROVIDER).toBe('msg91');
    expect(() => validateEnv({ ...msg91, MSG91_AUTH_KEY: undefined })).toThrow(/MSG91_AUTH_KEY/);
    expect(() => validateEnv({ ...msg91, MSG91_OTP_TEMPLATE_ID: undefined })).toThrow(
      /MSG91_OTP_TEMPLATE_ID/,
    );
    expect(() => validateEnv({ ...msg91, MSG91_BASE_URL: 'http://control.msg91.com' })).toThrow(
      /https/,
    );
    expect(() => validateEnv({ ...msg91, MSG91_AUTH_KEY: 'short' })).toThrow(/MSG91_AUTH_KEY/);
    expect(() => validateEnv({ ...msg91, MSG91_OTP_VARIABLE: 'bad name!' })).toThrow(
      /MSG91_OTP_VARIABLE/,
    );
    expect(() => validateEnv({ ...msg91, SMS_HTTP_TIMEOUT_MS: '10' })).toThrow(
      /SMS_HTTP_TIMEOUT_MS/,
    );
    expect(() => validateEnv({ ...base, SMS_PROVIDER: 'twilio' })).toThrow(/SMS_PROVIDER/);
    // the key can come from a mounted secret file instead
    expect(() =>
      validateEnv({
        ...msg91,
        MSG91_AUTH_KEY: undefined,
        MSG91_AUTH_KEY_FILE: '/run/secrets/msg91',
      }),
    ).not.toThrow();
  });

  it('builds the adapter from env (key from a secret file) and falls back to the simulator only when selected', () => {
    const sim = { provider: 'simulator', isSimulator: true } as unknown as SimulatorSms;
    expect(buildSmsProviders(validateEnv(base), sim)[0]).toBe(sim);
    const [p] = buildSmsProviders(validateEnv(msg91), sim);
    expect(p!.provider).toBe('msg91');
    expect(p!.isSimulator).toBe(false);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('node:fs') as typeof import('node:fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const os = require('node:os') as typeof import('node:os');
    const file = `${fs.mkdtempSync(`${os.tmpdir()}/msg91-`)}/key`;
    fs.writeFileSync(file, `${KEY}\n`, { mode: 0o600 });
    const env = validateEnv({ ...msg91, MSG91_AUTH_KEY: undefined, MSG91_AUTH_KEY_FILE: file });
    expect(buildSmsProviders(env, sim)[0]!.provider).toBe('msg91');
    expect(() =>
      buildSmsProviders(
        validateEnv({
          ...msg91,
          MSG91_AUTH_KEY: undefined,
          MSG91_AUTH_KEY_FILE: '/nonexistent/key',
        }),
        sim,
      ),
    ).toThrow();
  });
});
